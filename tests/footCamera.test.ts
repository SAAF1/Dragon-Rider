import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Collider } from '../src/physics/collider';
import { FootCamera } from '../src/play/footCamera';

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => {
  const g = new THREE.BoxGeometry(w, h, d);
  return { position: g.attributes.position!.array, index: g.index!.array, matrix: new THREE.Matrix4().makeTranslation(x, y, z).elements };
};
const FLOOR = box(60, 1, 60, 0, -0.5, 0);

/** Walk or fall along a path and return how far the camera moved in each frame, and how far it stands off. */
function follow(solids: Collider, path: (t: number) => [number, number, number], seconds: number, fps = 60) {
  const view = new THREE.PerspectiveCamera(), camera = new FootCamera(view, solids), last = new THREE.Vector3();
  const moved: number[] = [], off: number[] = [];
  camera.cut(0);
  for (let i = 0; i < seconds * fps; i++) {
    const [x, y, z] = path(i / fps);
    camera.update({ x, y, z }, 0, 1, 0, 0, 1 / fps);
    if (i > fps) moved.push(view.position.distanceTo(last));
    last.copy(view.position);
    off.push(view.position.distanceTo(new THREE.Vector3(x, y + 1.55, z)));
  }
  return { moved: Math.max(...moved), nearest: Math.min(...off.slice(fps)), last: off.at(-1)! };
}

describe('the camera on foot', () => {
  it('does not leap when a post stands beside the head, or crosses the view', () => {
    // The walker passes 30 cm from the first post and 20 cm from the second
    const posts = new Collider([FLOOR, box(0.2, 4, 0.2, 0.4, 2, 6), box(0.2, 4, 0.2, -0.3, 2, 10)]);
    const { moved, nearest } = follow(posts, (t) => [0, 0, t * 2], 9);
    expect(moved).toBeLessThan(0.25);
    expect(nearest).toBeGreaterThan(2.5);
  });

  it('comes in before a wall, and never stands inside it', () => {
    const { last } = follow(new Collider([FLOOR, box(20, 8, 2, 0, 4, -3)]), () => [0, 0, 0], 3);
    expect(last).toBeLessThan(2);
  });

  it('glides past the edge of a deck that the walker drops off', () => {
    const { moved } = follow(new Collider([box(20, 0.6, 20, 0, -0.3, -10)]), (t) => (t < 2 ? [0, 0, -2 + t] : [0, -5 * (t - 2) ** 2, t - 2]), 3.2);
    expect(moved).toBeLessThan(0.6);
  });

  it('falls as smoothly as the walker', () => {
    const { moved } = follow(new Collider([box(1, 1, 1, 500, 0, 0)]), (t) => [0, 900 - Math.min(35 * t, 400), 0], 5, 120);
    expect(moved).toBeLessThan(35 / 120 + 0.02);
  });
});
