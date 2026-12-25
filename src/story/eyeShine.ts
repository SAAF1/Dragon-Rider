import * as THREE from 'three/webgpu';
import { positionGeometry, smoothstep, vec3 } from 'three/tsl';
import { shines } from '../rendering/behind';

/** From the middle of the head bone to the right eye as the lynx stands at rest, in metres. The left eye mirrors it. */
const EYE = new THREE.Vector3(0.066, 0.07, 0.2), SIZE = 0.026;
const at = new THREE.Vector3(), out = new THREE.Vector3(), to = new THREE.Vector3(), turn = new THREE.Quaternion(), rest = new THREE.Quaternion();

/** At dusk the eyes of a beast throw back whatever light there is, but only to those they look at. */
export class EyeShine {
  readonly glints: THREE.Mesh[];
  private readonly head: THREE.Object3D | undefined;
  /** From the head bone's own axes to the beast's: right, up and ahead. */
  private readonly level = new THREE.Quaternion();

  constructor(private readonly body: THREE.Object3D) {
    this.head = body.getObjectByName('head');
    body.updateMatrixWorld(true);
    if (this.head) this.level.copy(this.head.getWorldQuaternion(rest)).invert().multiply(body.getWorldQuaternion(turn));
    const soft = smoothstep(1, 0, positionGeometry.xy.length());
    const material = shines(new THREE.MeshBasicNodeMaterial(), vec3(1, 0.72, 0.25).mul(soft.mul(soft).mul(1.5)) as unknown as THREE.Node<'vec3'>);
    const shape = new THREE.CircleGeometry(1, 14);
    this.glints = [1, -1].map(() => new THREE.Mesh(shape, material));
    for (const glint of this.glints) glint.visible = false;
  }

  hide(): void {
    for (const glint of this.glints) glint.visible = false;
  }

  /** After the body has moved. The glints live in the body's parent. */
  shine(camera: THREE.Camera): void {
    if (!this.head) return;
    this.body.updateWorldMatrix(true, true);
    this.head.getWorldQuaternion(turn).multiply(this.level);
    const size = this.body.scale.x;
    this.glints.forEach((glint, i) => {
      const side = i ? -1 : 1;
      this.head!.getWorldPosition(at).add(out.copy(EYE).setX(EYE.x * side).multiplyScalar(size).applyQuaternion(turn));
      to.copy(camera.position).sub(at);
      const far = to.length();
      // Eyes that look past us are dark, and from close by they are only eyes
      const facing = out.set(0.42 * side, 0.05, 0.9).normalize().applyQuaternion(turn).dot(to.divideScalar(far));
      const share = THREE.MathUtils.smoothstep(facing, 0.35, 0.8) * THREE.MathUtils.smoothstep(far, 1.2, 3.5);
      glint.visible = share > 0.02;
      // Never smaller than a point that can be seen
      glint.scale.setScalar(Math.max(SIZE, far * 0.0023) * share);
      glint.position.copy(at).addScaledVector(to, 0.08);
      glint.quaternion.copy(camera.quaternion);
    });
  }
}
