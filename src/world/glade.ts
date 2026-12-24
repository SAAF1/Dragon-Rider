import * as THREE from 'three/webgpu';
import { GLADE } from './terrainLayout';

/** Where the glade lies in the world: its middle at the nest, -z towards the cleft that the low sun shines through. */
export const GLADE_MATRIX = new THREE.Matrix4().makeRotationY(GLADE.turn).setPosition(...GLADE.position);

/** The pool under the glade's fall, in the glade's own metres: middle, half its size along x and z, and the height of the water. Its bed is 1 m deep. foot: where the fall strikes it, in the world. */
export const POOL = { x: 2, z: -6.2, rx: 2.9, rz: 2.9, level: -0.15, foot: new THREE.Vector3(3.05, 0, -8.1).applyMatrix4(GLADE_MATRIX) };

/** Places in the glade where nothing grows, as boxes in its own metres: round the nest, and in the pool. */
const BARE = [
  { low: new THREE.Vector3(-1.3, -1, -1.3), high: new THREE.Vector3(1.3, 1, 1.3) },
  { low: new THREE.Vector3(POOL.x - POOL.rx * 0.95, -2, POOL.z - POOL.rz * 0.6), high: new THREE.Vector3(POOL.x + POOL.rx * 0.95, 1, POOL.z + POOL.rz * 0.6) },
  { low: new THREE.Vector3(POOL.x - POOL.rx * 0.6, -2, POOL.z - POOL.rz * 0.95), high: new THREE.Vector3(POOL.x + POOL.rx * 0.6, 1, POOL.z + POOL.rz * 0.95) },
];

export function gladePrints(): { print: { inverse: THREE.Matrix4; low: THREE.Vector3; high: THREE.Vector3 }; centre: THREE.Vector3; radius: number }[] {
  const inverse = GLADE_MATRIX.clone().invert();
  return BARE.map(({ low, high }) => {
    const ball = new THREE.Box3(low, high).getBoundingSphere(new THREE.Sphere()).applyMatrix4(GLADE_MATRIX);
    return { print: { inverse, low, high }, centre: ball.center, radius: ball.radius };
  });
}
