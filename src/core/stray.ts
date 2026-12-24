import * as THREE from 'three/webgpu';
import type { Collider } from '../physics/collider';
import { rng } from '../world/noise';
import { ZONES } from '../world/zones';
import type { View } from './shots';

/**
 * A view nobody has chosen: a random place that a player could fly through, seen as the game's camera would see it, at a random time of the
 * world's day. For judging the game itself and not only the views that were composed for it.
 */
export function strayView(seed: number, rocks: Collider): View {
  const random = rng(seed * 7919 + 13), between = (a: number, b: number) => a + (b - a) * random();
  const free = (p: THREE.Vector3, room: number) => !rocks.nearest(p, room, { distance: room, x: 0, y: 0, z: 0 });
  // Islands are hollow. From inside one, no straight way leads out
  const outside = (p: THREE.Vector3) => [[0, 1, 0], [0.8, 0.6, 0], [-0.8, 0.6, 0], [0, 0.6, 0.8], [0, 0.6, -0.8]].some(([x, y, z]) => {
    const from = p.clone(), step = new THREE.Vector3(x, y, z).multiplyScalar(200);
    for (let i = 0; i < 6; i++) if (rocks.sweep(from, from.clone().add(step), 0.5) < 1) return false; else from.add(step);
    return true;
  });
  const zones = Object.entries(ZONES) as [View['zone'], (typeof ZONES)[View['zone']]][];
  const eye = new THREE.Vector3(), dragon = new THREE.Vector3();
  for (let i = 0; i < 4000; i++) {
    const [zone, { centre, altitude }] = zones[Math.floor(random() * zones.length)]!;
    const angle = between(0, Math.PI * 2), far = 1100 * Math.sqrt(random()), way = between(0, Math.PI * 2), behind = between(11, 17);
    dragon.set(centre[0] + Math.sin(angle) * far, between(Math.max(altitude[0] - 100, 12), altitude[1]), centre[1] + Math.cos(angle) * far);
    eye.copy(dragon).add(new THREE.Vector3(-Math.sin(way) * behind, between(1.5, 5), -Math.cos(way) * behind));
    // Near something, as most of the game is, but with room to be there
    if (!free(dragon, 13) || !free(eye, 6) || free(dragon, 260) || rocks.sweep(eye, dragon, 1) < 1 || !outside(eye)) continue;
    const target = dragon.clone().add(new THREE.Vector3(0, 1.5, 0));
    return {
      id: 'stray', zone, look: 'arches_golden', time: between(0, 3600),
      dragon: { ahead: eye.distanceTo(dragon), right: 0, up: -1.5, heading: between(-25, 25), pitch: between(-15, 15), bank: between(-35, 35), beat: random(), effort: between(0.2, 0.9) },
      camera: { position: eye.toArray(), target: target.toArray(), fov: 62 },
    };
  }
  throw new Error('Found no free place');
}
