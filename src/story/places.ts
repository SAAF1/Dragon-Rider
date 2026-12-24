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

/** The mouth of the grotto: a wet ledge behind the lowest fall, right under the fishers' deck. */
export const PORCH = new Site(new THREE.Vector3(-1591.8, 100, 519.3), 0.4);
/** Where Silverfin leap, and the warm cliff air that lifts a loaded glider home. */
export const FISHING = new THREE.Vector3(-1490, 0, 690);
export const WAY_HOME: readonly Thermal[] = [{ x: -1556, z: 588, radius: 46, low: 0, high: 230, lift: 11 }];
/** Three arches for the first flight, each with the heading that leads through it. */
export const ARCHES = [
  { at: new THREE.Vector3(-1153, 150, 621), heading: 0.5 + Math.PI, radius: 44 },
  { at: new THREE.Vector3(900, 1040, -220), heading: 0.06 + Math.PI, radius: 58 },
  { at: new THREE.Vector3(670, 1165, -900), heading: -0.35 + Math.PI, radius: 48 },
] as const;
/** Warm columns on the way up there. They blow in free flight too. */
export const CLIMBS: readonly Thermal[] = [
  { x: -1340, z: 780, radius: 95, low: 0, high: 1100, lift: 9 }, { x: 480, z: 220, radius: 100, low: 200, high: 1600, lift: 9 },
];
export const SKIM = new THREE.Vector3(150, 12, 420);
