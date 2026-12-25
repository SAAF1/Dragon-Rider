import * as THREE from 'three/webgpu';
import type { Jet, Thermal } from '../physics/wind';
import { GLADE, NEST_LEDGE } from '../world/terrainLayout';
import { NEST, Site } from './sets';
import type { Lamp } from './watch';

/** Where Act I happens, in world metres. */

/** The fishers' deck at the foot of Skarhold's great spire, 283 m up. The sea arch is in full view from its rail. */
export const DECK = {
  spawn: new THREE.Vector3(-1601, 283.4, 518.6),
  heading: 0.5,
  /** The gap in the railing beside the crane. */
  rail: new THREE.Vector3(-1601.7, 284.6, 528.4),
  /** Straight out through the gap, for whoever is about to jump. */
  off: new THREE.Vector3(-1596.9, 284.6, 534.8),
  /** Where the player starts when they are to take off: straight ahead leads through the gap. */
  start: new THREE.Vector3(-1603.1, 283.4, 519),
  ahead: 0.15,
  /** Where villagers work and talk, and the crane's wheel. */
  folk: [new THREE.Vector3(-1605.4, 283.4, 520.6), new THREE.Vector3(-1596.6, 283.4, 522.6)],
  wheel: new THREE.Vector3(-1604.6, 283.4, 524),
};

/** Under the sea arch: z points from the back wall into the opening, x along the wall to the south. */
export const LEDGE = new Site(new THREE.Vector3(...NEST_LEDGE.position), NEST_LEDGE.turn);
/** The nest in the ledge's own metres. */
export const NEST_AT = NEST;

/** The hollow behind the lowest fall, open to the sky: the nest in the middle, -z towards the pool and the cleft. */
export const GROTTO = new Site(new THREE.Vector3(...GLADE.position), GLADE.turn);
/** The heading the sun stands at when it shines in through the cleft. */
export const CLEFT = GLADE.turn + Math.PI + 0.38;

/** Two warm columns on the way from the deck to the ledge. Either one makes up for a clumsy start. */
export const UPDRAFTS: readonly Thermal[] = [
  { x: -1432, z: 560, radius: 42, low: 60, high: 420, lift: 12.8 },
  { x: -1232, z: 556, radius: 40, low: 60, high: 400, lift: 10.4 },
];
/** Air pushed up along the cliff below the landing, gone at its height. Not drawn: it only saves those who arrive a little low. */
const eave = LEDGE.at(-37, 0, 27);
export const SHELTER: Thermal = { x: eave.x, z: eave.z, radius: 30, low: 80, high: 262, lift: 14 };
/** Lower than this, a glider is carried back to the deck. */
export const TOO_LOW = 135;

/** The ledge outside the cleft, right under the fishers' deck. z points away from the cliff. */
export const PORCH = new Site(GROTTO.at(-6.2, 0, -14.6), GLADE.turn - Math.PI);
/** Where Silverfin leap, and the warm cliff air that lifts a loaded glider home. */
export const FISHING = new THREE.Vector3(-1490, 0, 690);
/** Away from the shoal, for whoever has come down too low and must climb for another try. */
export const ANOTHER_TRY: readonly Thermal[] = [{ x: -1415, z: 592, radius: 42, low: -40, high: 230, lift: 17 }];
export const WAY_HOME: readonly Thermal[] = [{ x: -1527, z: 642, radius: 66, low: -40, high: 205, lift: 26 }];
/** Three arches for the first flight, each with the heading that leads through it. */
export const ARCHES = [
  { at: new THREE.Vector3(-1153, 150, 621), heading: 0.5 + Math.PI, radius: 44 },
  { at: new THREE.Vector3(900, 1040, -220), heading: 0.06 + Math.PI, radius: 58 },
  { at: new THREE.Vector3(670, 1165, -900), heading: -0.35 + Math.PI, radius: 48 },
] as const;
/**
 * The way up from the sea arch to the great one. Straight across, there is a wall of rock 80 m past the sea arch and the great arch's own isle at the
 * end, so it goes round by the open sea and comes in from the front. 60 m on either side of it are free.
 */
export const CLIMB = [ARCHES[0].at, new THREE.Vector3(-960, 190, 675), new THREE.Vector3(800, 980, 200), ARCHES[1].at] as const;
/** The point of a way to make for next: the end of the last leg whose start lies behind, or is as good as reached. */
export function onward(way: readonly THREE.Vector3[], p: THREE.Vector3): THREE.Vector3 {
  for (let i = way.length - 1; i > 1; i--) {
    const from = way[i - 1]!, before = way[i - 2]!, leg = from.clone().sub(before);
    if (p.clone().sub(from).dot(leg.normalize()) > -60) return way[i]!;
  }
  return way[1]!;
}
/** A river of fast air along the long part of it, so that the climb is a rush. */
export const UPSTREAM: Jet = { from: CLIMB[1].toArray(), to: CLIMB[2].toArray(), radius: 170, speed: 95 };
/** Over the water in front of the fishers' deck, where the raid is fought, and the two decks that the drakes dive on. */
export const RAID_MIDDLE = new THREE.Vector3(-1400, 340, 850);
export const RAID_DECKS = [new THREE.Vector3(-1596.5, 283.4, 524.5), new THREE.Vector3(-1610, 283.4, 517)];
/** Roofs further up that burn already when Kael first sees the smoke. */
export const FIRES_AFAR = [new THREE.Vector3(-1594, 290, 526), new THREE.Vector3(-1536, 694, 404), new THREE.Vector3(-1652, 650, 446)];
/** What stands over them: big enough to be seen from the sea two kilometres away, and lit red from below. */
export const PALL = { size: 26, high: 400, life: 64, grow: 6.5, puffs: 24, white: 0.07, cover: 0.95, carried: 0.4, under: new THREE.Color(1.2, 0.4, 0.1) };
/** Air rushing up the chasm from the grotto to the village. */
export const CHASM: Jet = { from: [-1560, 95, 575], to: [-1500, 330, 720], radius: 70, speed: 20 };
/** Where Glimmer-Rays circle at dusk, and the lanterns that are swept over the bay from the fishers' deck. */
export const RAY_WATERS = new THREE.Vector3(-1385, 172, 760);
const spot = (x: number, y: number, z: number) => ({ x, y, z });
export const LAMPS: readonly Lamp[] = [
  // Straight home, without a look at the light, ends in it more often than not
  { at: spot(-1600.5, 286.8, 531.5), from: spot(-1530, 125, 720), to: spot(-1450, 135, 650), round: 9, phase: 0 },
  { at: spot(-1583, 286.8, 520), from: spot(-1590, 110, 650), to: spot(-1510, 120, 590), round: 8, phase: 0.35 },
  { at: spot(-1592, 286.8, 526), from: spot(-1420, 150, 700), to: spot(-1470, 145, 790), round: 11, phase: 0.6 },
];
export const SKIM = new THREE.Vector3(150, 12, 420);
