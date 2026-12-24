import * as THREE from 'three/webgpu';
import { dot, float, max, normalize, smoothstep, vec2 } from 'three/tsl';
import { LIGHT } from '../light/surroundings';
import { SUN } from '../rendering/sun';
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

/** The way out through the cleft, level, as places.ts has it. */
const CLEFT = GLADE.turn + Math.PI + 0.38;

/**
 * Share of the sun that reaches things in the glade. The map of the world's sunlight has cells far larger than the whole place, so it can only be asked about
 * what stands outside: the walls let the sun in through the cleft, and from high above.
 */
export function gladeSun(p: THREE.Node<'vec3'>): THREE.Node<'float'> {
  const way = SUN.direction as unknown as THREE.Node<'vec3'>;
  const cleft = smoothstep(0.72, 0.93, dot(normalize(way.xz), vec2(Math.sin(CLEFT), Math.cos(CLEFT)))).mul(smoothstep(0.75, 0.5, way.y)), above = smoothstep(0.7, 0.9, way.y);
  return LIGHT.sunShare(p.add(way.mul(float(90))) as THREE.Node<'vec3'>).mul(max(cleft, above)) as THREE.Node<'float'>;
}
