import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { closeUp } from '../src/story/film';

/** Where a point is in the picture: -1 to 1, to the right and up. */
const seen = (shot: ReturnType<typeof closeUp>, p: THREE.Vector3) => {
  const camera = new THREE.PerspectiveCamera(shot.fov as number, 16 / 9, 0.05, 100);
  camera.position.copy((shot.from as (t: number) => THREE.Vector3)(0));
  camera.lookAt(shot.at as THREE.Vector3);
  camera.updateMatrixWorld();
  return p.clone().project(camera);
};

describe('a close-up', () => {
  it('leaves room in front of the eyes, from either side and whatever way somebody looks', () => {
    const face = new THREE.Vector3(3, 1.6, -2);
    for (const heading of [0, 1.3, -2.4]) for (const side of [0.42, -0.42, 0.7]) {
      const shot = closeUp({ face, heading }, side, 1.45, { fov: 24, drop: 0.18 });
      const at = seen(shot, face), looks = seen(shot, face.clone().add(new THREE.Vector3(Math.sin(heading) * 0.2, 0, Math.cos(heading) * 0.2))).x - at.x;
      expect(Math.sign(at.x)).toBe(-Math.sign(looks));
      expect(Math.abs(at.x)).toBeGreaterThan(0.12);
      expect(at.y).toBeGreaterThan(0.25);
    }
  });
});
