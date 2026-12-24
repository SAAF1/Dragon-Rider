import type * as THREE from 'three/webgpu';
import { ZONES } from '../world/zones';
import type { Fall, Place } from './mixer';

/**
 * Finds the waterfalls in the finished world. terrainWater.ts draws them all as one mesh of strips and marks each vertex
 * with life = (place across, place along, layer, reaches the sea); the first layer's left and right edges are read back here.
 */
export function findFalls(world: THREE.Object3D): Fall[] {
  const falls: Fall[] = [];
  world.traverse((node) => {
    const attributes = (node as THREE.Mesh).geometry?.attributes;
    const life = attributes?.life, at = attributes?.position;
    if (!life || !at || life.itemSize !== 4) return;
    let left: Place | undefined;
    for (let i = 0; i < life.count; i++) {
      if (life.getZ(i) !== 0) continue;
      const here = { x: at.getX(i), y: at.getY(i), z: at.getZ(i) };
      if (life.getX(i) === 0) {
        left = here;
        if (life.getY(i) === 0) falls.push({ width: 0, points: [] });
      } else if (life.getX(i) === 1 && left) {
        const fall = falls.at(-1)!;
        if (!fall.points.length) fall.width = Math.hypot(here.x - left.x, here.z - left.z);
        fall.points.push({ x: (here.x + left.x) / 2, y: (here.y + left.y) / 2, z: (here.z + left.z) / 2 });
      }
    }
  });
  return falls;
}

const { centre, altitude } = ZONES.skarhold;
export const VILLAGE: Place = { x: centre[0], y: (altitude[0] + altitude[1]) / 2, z: centre[1] };
