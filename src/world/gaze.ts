import * as THREE from 'three/webgpu';

/** Metres and radians the camera may move before what it sees is worked out again. */
const MOVE = 2, TURN = 0.05;

const projection = new THREE.Matrix4(), ball = new THREE.Sphere();

/** What the camera sees, with enough to spare that it need not be asked every frame. */
export class Gaze {
  readonly eye = new THREE.Vector3(Infinity, 0, 0);
  private readonly way = new THREE.Quaternion();
  private zoom = 0;
  private readonly frustum = new THREE.Frustum();

  /** True when the camera has moved, turned or zoomed so far that everything must be looked at again. */
  moved(camera: THREE.Camera): boolean {
    const zoom = camera.projectionMatrix.elements[5]!;
    if (camera.position.distanceTo(this.eye) < MOVE && camera.quaternion.angleTo(this.way) < TURN && Math.abs(zoom / this.zoom - 1) < 0.03) return false;
    this.eye.copy(camera.position);
    this.way.copy(camera.quaternion);
    this.zoom = zoom;
    this.frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    return true;
  }

  sees(centre: THREE.Vector3, radius: number): boolean {
    return this.frustum.intersectsSphere(ball.set(centre, radius + MOVE + centre.distanceTo(this.eye) * (TURN + 0.03)));
  }
}

/** The directions that a patch of surface faces: an axis, and the sine of the angle that its triangles stray from it. A sine of 1 is every way. */
export interface Facing { axis: THREE.Vector3; stray: number }

const side = new THREE.Vector3(), edge = new THREE.Vector3(), corner = new THREE.Vector3();

/** Work out which way some triangles face. at reads a corner. */
export function facingOf(triangles: readonly number[], at: (i: number, out: THREE.Vector3) => THREE.Vector3): Facing {
  const normals: THREE.Vector3[] = [], axis = new THREE.Vector3();
  for (const t of triangles) {
    at(t, corner);
    at(t + 1, side).sub(corner);
    at(t + 2, edge).sub(corner);
    const n = side.clone().cross(edge);
    if (n.lengthSq() < 1e-12) continue;
    normals.push(n.normalize());
    axis.add(n);
  }
  if (axis.lengthSq() < 1e-6) return { axis: new THREE.Vector3(0, 1, 0), stray: 1 };
  axis.normalize();
  const cos = normals.reduce((least, n) => Math.min(least, n.dot(axis)), 1);
  return { axis, stray: cos <= 0 ? 1 : Math.sqrt(1 - cos * cos) };
}

/** Whether every triangle of a patch turns its back to an eye. spare: how far, as a sine, it must be turned beyond that. */
export function turnedAway({ axis, stray }: Facing, centre: THREE.Vector3, radius: number, eye: THREE.Vector3, spare = 0): boolean {
  if (stray >= 1) return false;
  side.copy(centre).sub(eye);
  const far = side.length();
  return far > radius && side.dot(axis) > far * Math.min(stray + spare, 1) + radius;
}
