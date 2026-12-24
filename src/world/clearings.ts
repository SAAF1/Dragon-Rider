import * as THREE from 'three/webgpu';
import { ZONES } from './zones';

/** Ground that people have cleared for a building: a box, x and z in metres to either side of a turned middle, and heights in the world. */
interface Clearing { frame: THREE.Matrix4; x: readonly [number, number]; z: readonly [number, number]; y: readonly [number, number] }

const [dx, dz] = ZONES.academy.centre;
/** The academy's landing court on the flat top of the western isle, turned so that its buildings look out to the rings. */
export const COURT = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(dx - 554, 1673.2, dz + 272);

const CLEARINGS: readonly Clearing[] = [{ frame: COURT.clone().invert(), x: [-33, 33], z: [-17, 45], y: [1640, 1700] }];

const local = new THREE.Vector3();
/** Whether trees and bushes have been cut at a place. */
export const cleared = (p: THREE.Vector3): boolean => CLEARINGS.some(({ frame, x, z, y }) => {
  if (p.y < y[0] || p.y > y[1]) return false;
  local.copy(p).applyMatrix4(frame);
  return local.x > x[0] && local.x < x[1] && local.z > z[0] && local.z < z[1];
});
