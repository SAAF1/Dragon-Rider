import * as THREE from 'three/webgpu';
import { cameraPosition, dot, float, mix, mx_noise_float, normalize, normalWorld, positionLocal, positionWorld, pow, vec3 } from 'three/tsl';
import { shared } from '../light/shared';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm, rng } from '../world/noise';

const SHARDS = 90, RADIUS = 6.5;
const helper = new THREE.Object3D(), spin = new THREE.Vector3();

/** A boulder of storm-ice that falls through the air, and what is left of it when Tempest-Fire strikes. */
export class StormIce {
  readonly object = new THREE.Group();
  readonly at = new THREE.Vector3();
  readonly going = new THREE.Vector3();
  whole = false;
  private readonly boulder: THREE.Mesh;
  private readonly shards: THREE.InstancedMesh;
  private readonly bits: { at: THREE.Vector3; way: THREE.Vector3; turn: THREE.Vector3; size: number; left: number }[] = [];
  /** 0 cold, 1 about to burst. */
  readonly heat = shared(0);
  private turned = 0;

  constructor() {
    const ball = new THREE.IcosahedronGeometry(1, 9);
    for (const name of ['uv', 'normal']) ball.deleteAttribute(name);
    const g = mergeVertices(ball), p = g.attributes.position!, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      // Broken along planes, not round
      const plane = Math.abs(fbm(v.x * 1.3, v.y * 1.3, v.z * 1.3, 4)), fine = fbm(v.x * 4, v.y * 4, v.z * 4, 9);
      v.multiplyScalar(RADIUS * (0.78 + Math.round(plane * 7) / 7 * 0.5 + fine * 0.1));
      p.setXYZ(i, v.x * 0.86, v.y * 1.2, v.z);
    }
    const flat = g.toNonIndexed();
    flat.computeVertexNormals();
    const material = this.material();
    this.boulder = new THREE.Mesh(flat, material);
    this.boulder.frustumCulled = false;
    this.shards = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1, 0).scale(0.5, 1.25, 0.6), material, SHARDS);
    this.shards.frustumCulled = false;
    this.object.add(this.boulder, this.shards);
    this.hide();
  }

  private material(): THREE.Material {
    const m = new THREE.MeshPhysicalNodeMaterial({ metalness: 0, clearcoat: 1, clearcoatRoughness: 0.12 });
    const eye = normalize(cameraPosition.sub(positionWorld)), rim = pow(float(1).sub(dot(normalWorld, eye).abs()), 2.4);
    const crack = pow(float(1).sub(mx_noise_float(positionLocal.mul(0.62)).abs()), 14), cloud = mx_noise_float(positionLocal.mul(0.35)).mul(0.5).add(0.5);
    m.colorNode = mix(vec3(0.05, 0.12, 0.2), vec3(0.42, 0.6, 0.72), cloud);
    m.roughnessNode = mix(float(0.12), float(0.5), cloud);
    // Light is caught inside it
    m.emissiveNode = vec3(0.05, 0.16, 0.34).mul(rim.mul(1.3).add(0.12)).add(vec3(0.35, 0.68, 1).mul(crack).mul(this.heat.mul(9).add(0.1)));
    return m;
  }

  drop(at: THREE.Vector3, going: THREE.Vector3): void {
    this.at.copy(at);
    this.going.copy(going);
    this.whole = this.object.visible = this.boulder.visible = true;
    this.heat.value = 0;
    this.shards.count = 0;
    this.bits.length = 0;
  }

  hide(): void {
    this.whole = this.object.visible = false;
  }

  shatter(): void {
    if (!this.whole) return;
    this.whole = this.boulder.visible = false;
    const random = rng(Math.floor(this.at.x + this.at.y));
    for (let i = 0; i < SHARDS; i++) {
      const way = new THREE.Vector3(random() - 0.5, random() - 0.42, random() - 0.5).normalize(), size = 0.4 + random() ** 3 * 3.4;
      this.bits.push({ at: this.at.clone().addScaledVector(way, RADIUS * 0.6 * random()), way: way.multiplyScalar(14 + random() * 34 / (0.6 + size)).add(this.going), turn: new THREE.Vector3(random() * 9, random() * 9, random() * 9), size, left: 2.4 + random() * 1.8 });
    }
  }

  draw(dt: number): void {
    if (!this.object.visible) return;
    this.turned += dt;
    if (this.whole) {
      this.boulder.position.copy(this.at);
      this.boulder.rotation.set(this.turned * 0.5, this.turned * 0.31, 0.3);
    }
    this.bits.forEach((b, i) => {
      b.left -= dt;
      b.way.y -= 7 * dt;
      b.way.multiplyScalar(Math.exp(-0.5 * dt));
      b.at.addScaledVector(b.way, dt);
      spin.copy(b.turn).multiplyScalar(this.turned);
      helper.position.copy(b.at);
      helper.rotation.set(spin.x, spin.y, spin.z);
      helper.scale.setScalar(b.size * Math.min(1, Math.max(b.left, 0)));
      helper.updateMatrix();
      this.shards.setMatrixAt(i, helper.matrix);
    });
    this.shards.count = this.bits.length;
    this.shards.instanceMatrix.needsUpdate = true;
  }
}
