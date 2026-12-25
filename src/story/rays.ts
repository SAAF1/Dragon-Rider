import * as THREE from 'three/webgpu';
import { loadAsset } from '../world/assets';
import { facing, rayHerd, type Herd } from '../world/wildlife';
import { ESCORT, type Escort } from './escort';

/** Glimmer-Rays that circle under the arches at dusk. Where each one is follows from the clock alone. */
export const RAYS = { count: 6, radius: 24, round: 17 } as const;

export function rayAt(i: number, time: number, centre: { x: number; y: number; z: number }): { x: number; y: number; z: number; heading: number; bank: number } {
  const a = (time / RAYS.round + i / RAYS.count) * Math.PI * 2, out = RAYS.radius * (0.75 + 0.25 * Math.sin(i * 2.4));
  return { x: centre.x + Math.sin(a) * out, y: centre.y + Math.sin(a * 2 + i) * 3.5 + (i % 3) * 2 - 2, z: centre.z + Math.cos(a) * out, heading: a + Math.PI / 2, bank: -0.35 };
}

const at = new THREE.Vector3(), ahead = new THREE.Vector3();

export class RaySchool extends THREE.Group {
  readonly centre = new THREE.Vector3();
  private taken = -1;

  static async load(): Promise<RaySchool> {
    const gltf = await loadAsset('glimmer_ray'), { scene } = gltf, herd = rayHerd(gltf, ESCORT.pods * ESCORT.each);
    const model = scene.getObjectByName('glimmer_ray_LOD1') as THREE.Mesh;
    model.removeFromParent();
    const m = model.material as THREE.MeshStandardMaterial;
    m.emissiveIntensity = 2.6;
    return new RaySchool(model, herd);
  }

  private constructor(private readonly model: THREE.Object3D, readonly herd: Herd) {
    super();
    for (let i = 0; i < RAYS.count; i++) this.add(new THREE.Group().add(model.clone()));
    this.visible = herd.visible = false;
  }

  /** Show those that fly along with Vael, or none. */
  along(escort: Escort | undefined, camera: THREE.Camera): void {
    this.herd.visible = !!escort;
    if (!escort) return;
    this.herd.update(camera, (i) => {
      const r = escort.rays[i]!;
      if (r.mood === 'deep' || r.mood === 'gone') return null;
      at.set(r.x, r.y, r.z);
      const matrix = facing(at, ahead.set(r.x + r.vx, r.y + r.vy, r.z + r.vz), 0.14 * Math.sin(r.beat * 0.4), 1.8 + 0.18 * (i % 4));
      return { matrix, swing: r.beat, sway: 0.55 };
    });
  }

  /** One to carry under the glider. */
  one(): THREE.Object3D {
    return new THREE.Group().add(this.model.clone());
  }

  begin(centre: THREE.Vector3): void {
    this.centre.copy(centre);
    this.taken = -1;
    this.visible = true;
  }

  near(p: THREE.Vector3, reach: number): { index: number; at: THREE.Vector3 } | undefined {
    let best: { index: number; at: THREE.Vector3 } | undefined, gap = reach;
    this.children.forEach((ray, index) => {
      const d = ray.position.distanceTo(p);
      if (index !== this.taken && d < gap) [best, gap] = [{ index, at: ray.position }, d];
    });
    return best;
  }

  take(index: number): void {
    this.taken = index;
  }

  update(time: number): void {
    if (!this.visible) return;
    this.children.forEach((ray, i) => {
      const r = rayAt(i, time, this.centre);
      ray.visible = i !== this.taken;
      ray.position.set(r.x, r.y, r.z);
      ray.rotation.set(0.06 * Math.sin(time * 2 + i), r.heading, r.bank + 0.12 * Math.sin(time * 1.7 + i), 'YXZ');
    });
  }
}
