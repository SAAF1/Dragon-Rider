import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { closeUp } from '../src/story/film';

/** Where a point is in the picture t seconds into a shot: -1 to 1, to the right and up. */
const seen = (shot: ReturnType<typeof closeUp>, p: THREE.Vector3, t = 0) => {
  const place = (v: typeof shot.at) => (typeof v === 'function' ? v(t) : v);
  const camera = new THREE.PerspectiveCamera(shot.fov as number, 16 / 9, 0.05, 100);
  camera.position.copy(place(shot.from));
  camera.lookAt(place(shot.at));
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

  it('goes along with a face that moves off, and not with a nod', () => {
    const who = { face: new THREE.Vector3(3, 1.6, -2), heading: 0.4 }, start = who.face.clone();
    const shot = closeUp({ get face() { return who.face.clone(); }, heading: 0.4 }, 0.42, 1.45), first = seen(shot, start);
    who.face.y -= 0.05;
    expect(seen(shot, start, 1).distanceTo(first)).toBeLessThan(0.05);
    who.face.x += 1;
    for (let t = 1; t < 5; t += 0.05) seen(shot, who.face, t);
    expect(Math.abs(seen(shot, who.face, 5).x)).toBeLessThan(0.75);
  });
});
