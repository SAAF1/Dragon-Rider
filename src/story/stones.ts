import * as THREE from 'three/webgpu';

const COUNT = 24, LIFE = 5;
interface Stone { at: THREE.Vector3; way: THREE.Vector3; axis: THREE.Vector3; turned: number; size: number; age: number; floor: number }
const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();

/** A few pebbles that heavy feet kick loose: they hop, roll and come to rest, and some go over the brink. */
export class Stones {
  readonly mesh: THREE.InstancedMesh;
  private readonly stones: Stone[] = [];

  constructor() {
    const shape = new THREE.IcosahedronGeometry(1, 0).scale(1, 0.7, 0.85);
    this.mesh = new THREE.InstancedMesh(shape, new THREE.MeshStandardNodeMaterial({ color: 0x5d5245, roughness: 0.95, flatShading: true }), COUNT);
    this.mesh.name = 'stones';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** way: where they are kicked to, in m/s. */
  kick(at: THREE.Vector3, way: THREE.Vector3, n: number): void {
    for (let i = 0; i < n; i++) {
      if (this.stones.length >= COUNT) this.stones.shift();
      const r = () => Math.random() - 0.5;
      this.stones.push({
        at: at.clone().add(new THREE.Vector3(r() * 0.7, 0.05, r() * 0.7)), way: way.clone().multiplyScalar(0.6 + Math.random() * 0.8).add(new THREE.Vector3(r() * 2, 1.2 + Math.random() * 1.8, r() * 2)),
        axis: new THREE.Vector3(r(), r(), r()).normalize(), turned: 0, size: 0.025 + Math.random() ** 2 * 0.06, age: 0, floor: at.y,
      });
    }
  }

  clear(): void {
    this.stones.length = 0;
    this.mesh.visible = false;
  }

  update(dt: number, ground: (at: THREE.Vector3) => number): void {
    this.mesh.visible = this.stones.length > 0;
    if (!this.mesh.visible) return;
    let n = 0;
    for (const p of this.stones) {
      p.age += dt;
      const speed = Math.hypot(p.way.x, p.way.z);
      if (speed > 0.05 || p.way.y !== 0) {
        p.way.y -= 9.8 * dt;
        p.at.addScaledVector(p.way, dt);
        p.turned += (speed / p.size) * dt * 0.35;
        const floor = ground(p.at) + p.size * 0.6;
        if (p.at.y < floor && p.at.y > floor - 0.6) {
          p.at.y = floor;
          p.way.y = p.way.y < -0.7 ? -p.way.y * 0.35 : 0;
          const kept = Math.exp(-(p.way.y ? 9 : 2.6) * dt * (p.way.y ? 4 : 1));
          p.way.x *= kept;
          p.way.z *= kept;
        }
      }
      // They sink away unseen when nobody looks at them any more
      const size = p.size * THREE.MathUtils.smoothstep(LIFE + 3 - p.age, 0, 1);
      this.mesh.setMatrixAt(n++, m.compose(p.at, q.setFromAxisAngle(p.axis, p.turned), s.setScalar(Math.max(size, 1e-4))));
    }
    while (this.stones[0] && this.stones[0].age > LIFE + 3) this.stones.shift();
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
