import * as THREE from 'three/webgpu';
import { swellHeight } from '../rendering/sea';
import { loadAsset } from '../world/assets';
import { unpackGeometry } from '../world/wildlife';

/** Silverfin that leap in turns round a place in the open sea. Where each one is follows from the clock alone. */
export const SHOAL = { count: 14, radius: 26, wait: 3.1, air: 1.7, high: 5.2, long: 11 } as const;

export interface Leap { x: number; z: number; /** Metres above the water. */ up: number; heading: number; /** Radians, nose up. */ pitch: number }

const share = (n: number) => { const s = Math.sin(n * 91.7 + 4.1) * 47453.5453; return s - Math.floor(s); };

/** One fish, or undefined while it is under water. */
export function leap(i: number, time: number, centre: { x: number; z: number }): Leap | undefined {
  const whole = SHOAL.wait + SHOAL.air, at = time + (i / SHOAL.count) * whole;
  const round = Math.floor(at / whole), t = (at - round * whole) / SHOAL.air;
  if (t > 1) return undefined;
  const a = share(i + round * 17.3) * Math.PI * 2, out = Math.sqrt(share(i * 3.1 + round)) * SHOAL.radius, heading = share(i * 7.7 + round * 2.9) * 1.2 + time * 0.05;
  const along = (t - 0.5) * SHOAL.long;
  return {
    x: centre.x + Math.sin(a) * out + Math.sin(heading) * along, z: centre.z + Math.cos(a) * out + Math.cos(heading) * along,
    up: 4 * SHOAL.high * t * (1 - t), heading, pitch: Math.atan2(4 * SHOAL.high * (1 - 2 * t), SHOAL.long),
  };
}

const helper = new THREE.Object3D();

export class Shoal extends THREE.InstancedMesh {
  readonly centre = new THREE.Vector3();
  private readonly fish = Array.from({ length: SHOAL.count }, () => new THREE.Vector3());
  private readonly gone = new Set<number>();
  private airborne = 0;

  static async load(): Promise<Shoal> {
    const { scene } = await loadAsset('silverfin');
    const mesh = scene.getObjectByName('silverfin_LOD0') as THREE.Mesh;
    return new Shoal(unpackGeometry(mesh), mesh.material as THREE.Material);
  }

  private constructor(geometry: THREE.BufferGeometry, material: THREE.Material) {
    super(geometry, material, SHOAL.count);
    this.frustumCulled = false;
    this.visible = false;
  }

  begin(centre: THREE.Vector3): void {
    this.centre.copy(centre);
    this.gone.clear();
    this.visible = true;
  }

  /** The nearest leaping fish within reach. */
  near(p: THREE.Vector3, reach: number): { index: number; at: THREE.Vector3 } | undefined {
    let best: { index: number; at: THREE.Vector3 } | undefined, gap = reach;
    for (let i = 0; i < this.airborne; i++) {
      const at = this.fish[i]!, d = at.distanceTo(p);
      if (d < gap) [best, gap] = [{ index: i, at }, d];
    }
    return best;
  }

  take(): void {
    this.gone.add(this.gone.size);
  }

  update(time: number): void {
    if (!this.visible) return;
    this.airborne = 0;
    for (let i = this.gone.size; i < SHOAL.count; i++) {
      const l = leap(i, time, this.centre);
      if (!l) continue;
      helper.position.set(l.x, swellHeight(l.x, l.z, time) + l.up, l.z);
      // Wriggling in the air
      helper.rotation.set(-l.pitch, l.heading + Math.sin(time * 19 + i) * 0.16, 0, 'YXZ');
      helper.scale.setScalar(1.5);
      helper.updateMatrix();
      this.setMatrixAt(this.airborne, helper.matrix);
      this.fish[this.airborne++]!.copy(helper.position);
    }
    this.count = this.airborne;
    this.instanceMatrix.needsUpdate = true;
  }
}
