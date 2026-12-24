import * as THREE from 'three/webgpu';
import { buildAcademy } from './academy';
import { buildCrown, type CrownPart } from './crown';
import { buildMeadows } from './meadows';
import { buildTerrain } from './terrain';
import { buildSkarhold } from './skarhold';
import { buildWildlife } from './wildlife';

/** One part of the world. update runs every frame, before drawing. */
export interface WorldPart {
  object: THREE.Object3D;
  update?: (camera: THREE.Camera, time: number) => void;
}

/** Every kit, one line each. Buildings stand on the rock listed before them. */
const PARTS: (() => Promise<WorldPart>)[] = [
  buildTerrain,
  buildSkarhold,
  buildAcademy,
  buildMeadows,
  buildWildlife,
];

export async function buildWorld(): Promise<WorldPart & { crown: CrownPart }> {
  const crown = buildCrown(), parts = await Promise.all([...PARTS.map((build) => build()), crown]);
  const object = new THREE.Group();
  object.add(...parts.map((p) => p.object));
  return { object, crown: await crown, update: (camera, time) => parts.forEach((p) => p.update?.(camera, time)) };
}
