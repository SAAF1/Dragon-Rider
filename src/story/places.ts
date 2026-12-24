import * as THREE from 'three/webgpu';
import type { Thermal } from '../physics/wind';
import { NEST, Site } from './sets';

/** Where Act I happens, in world metres. */

/** The fishers' deck at the foot of Skarhold's great spire, 283 m up. The sea arch is in full view from its rail. */
export const DECK = {
  spawn: new THREE.Vector3(-1601, 283.4, 518.6),
  heading: 0.5,
  /** The gap in the railing beside the crane. */
  rail: new THREE.Vector3(-1599.4, 284.6, 527.5),
  villager: new THREE.Vector3(-1605.2, 283.4, 520.2),
  villagerTurn: 2.1,
};

/** Under the sea arch: z points from the back wall into the opening, x along the wall to the south. */
export const LEDGE = new Site(new THREE.Vector3(-1082.2, 238, 582.1), Math.atan2(-Math.cos(0.5), Math.sin(0.5)));
/** The nest in the ledge's own metres. */
export const NEST_AT = NEST;

/** Deep inside the great spire, where nothing else is. */
export const GROTTO = new Site(new THREE.Vector3(-1680, 120, 260), 0);

/** Two warm columns on the way from the deck to the ledge. Either one makes up for a clumsy start. */
export const UPDRAFTS: readonly Thermal[] = [
  { x: -1432, z: 560, radius: 42, low: 60, high: 420, lift: 8 },
  { x: -1232, z: 556, radius: 40, low: 60, high: 400, lift: 6.5 },
];
/** Air pushed up along the cliff below the landing, gone at its height. Not drawn: it only saves those who arrive a little low. */
const eave = LEDGE.at(-37, 0, 27);
export const SHELTER: Thermal = { x: eave.x, z: eave.z, radius: 30, low: 80, high: 262, lift: 14 };
/** Lower than this, a glider is carried back to the deck. */
export const TOO_LOW = 135;
