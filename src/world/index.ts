import * as THREE from 'three/webgpu';
import { buildAcademy } from './academy';
import { buildCrown } from './crown';
import { buildGreybox } from './greybox';
import { buildSkarhold } from './skarhold';

/** One part of the world. update runs every frame, before drawing. */
export interface WorldPart {
  object: THREE.Object3D;
  update?: (camera: THREE.Camera, time: number) => void;
}

/** Finished kits are added here, one line each, and replace their section of greybox.ts. */
const PARTS: (() => Promise<WorldPart>)[] = [
  async () => ({ object: buildGreybox() }),
  buildSkarhold,
  buildAcademy,
  () => buildCrown(),
];

export async function buildWorld(): Promise<WorldPart> {
  const parts = await Promise.all(PARTS.map((build) => build()));
  const object = new THREE.Group();
  object.add(...parts.map((p) => p.object));
  return { object, update: (camera, time) => parts.forEach((p) => p.update?.(camera, time)) };
}
