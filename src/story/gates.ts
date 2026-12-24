import * as THREE from 'three/webgpu';
import { audio } from '../audio';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { attribute, float, mix, mx_noise_float, positionGeometry, smoothstep, vec3 } from 'three/tsl';
import { AIR } from '../light/worldField';
import type { Gate } from '../play/trials';
import { rng } from '../world/noise';
import { Mason, stone } from '../world/court';

const MOST = 14;
/** Radius of the opening as modelled; each gate is scaled from this. */
const SIZE = 22;
const GOLD = new THREE.Color(5.2, 2.9, 0.8), TEAL = new THREE.Color(0.16, 1.05, 1.1), DIM = new THREE.Color(0.02, 0.035, 0.04), FLASH = new THREE.Color(9, 6.6, 3.4);
const helper = new THREE.Object3D(), shade = new THREE.Color(), white = new THREE.Color();

/** Floating rings of old stone with light in a groove: gold for the next one, blue for those to come. */
export class Gates {
  readonly object = new THREE.Group();
  private gates: readonly Gate[] = [];
  private next = 0;
  private readonly flash = new Float32Array(MOST);
  private time = 0;
  private readonly glow: THREE.InstancedBufferAttribute;

  static async build(): Promise<Gates> {
    const mason = new Mason(), random = rng(9), n = 26;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2, clasp = i % 13 === 0, out = clasp ? 4.4 : 3.2 + random() * 0.4;
      mason.wedge(SIZE + 0.15, SIZE + out, a, b, (clasp ? 1.6 : 1.1) + random() * 0.1, clasp ? 1.7 : 1.2, 0.42 + random() * 0.24, clasp ? 0.35 : 0, 0.05);
    }
    // Upright, facing +z, with the first clasp at the crown
    const half = mason.build(), blocks = mergeGeometries([half.clone().rotateX(Math.PI / 2), half.rotateX(-Math.PI / 2)]);
    const light = new THREE.CylinderGeometry(SIZE + 0.1, SIZE + 0.1, 0.9, 104, 1, true).rotateX(Math.PI / 2);
    return new Gates(blocks, await stone(), light);
  }

  private readonly rings: THREE.InstancedMesh;
  private readonly lights: THREE.InstancedMesh;

  private constructor(blocks: THREE.BufferGeometry, material: THREE.Material, light: THREE.BufferGeometry) {
    this.rings = new THREE.InstancedMesh(blocks, material, MOST);
    this.rings.receiveShadow = true;
    const glowing = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    const colour = attribute<'vec3'>('glow', 'vec3'), across = smoothstep(0.45, 0, positionGeometry.z.abs());
    const run = mx_noise_float(positionGeometry.mul(0.5).add(vec3(0, AIR.time.mul(1.3), 0))).mul(0.45).add(0.8);
    glowing.colorNode = mix(colour, vec3(colour.dot(vec3(0.33))), float(0.15)).mul(across.pow(1.5)).mul(run);
    this.glow = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 3), 3);
    light.setAttribute('glow', this.glow);
    this.lights = new THREE.InstancedMesh(light, glowing, MOST);
    this.lights.renderOrder = 4;
    for (const mesh of [this.rings, this.lights]) mesh.frustumCulled = false;
    this.object.add(this.rings, this.lights);
    this.object.visible = false;
  }

  show(gates: readonly Gate[]): void {
    this.gates = gates;
    this.next = 0;
    this.flash.fill(0);
    this.object.visible = gates.length > 0;
    this.place();
    if (gates[0]) audio.play('gate_stone', gates[0], { delay: 0.4 });
  }

  /** One was flown through, or missed. */
  pass(next: number, hit: boolean): void {
    if (hit && next > 0) this.flash[next - 1] = 1;
    const gate = this.gates[Math.max(next - 1, 0)];
    if (gate) audio.play(hit ? 'gate_pass' : 'gate_miss', gate);
    this.next = next;
  }

  private place(): void {
    this.gates.forEach((g, i) => {
      helper.position.set(g.x, g.y + Math.sin(this.time * 0.7 + i * 1.9) * 0.7, g.z);
      helper.rotation.set(-g.pitch, g.heading, 0, 'YXZ');
      helper.scale.setScalar(g.radius / SIZE);
      helper.updateMatrix();
      this.rings.setMatrixAt(i, helper.matrix);
      this.lights.setMatrixAt(i, helper.matrix);
    });
    this.rings.count = this.lights.count = this.gates.length;
    this.rings.instanceMatrix.needsUpdate = this.lights.instanceMatrix.needsUpdate = true;
  }

  draw(dt: number): void {
    if (!this.object.visible) return;
    this.time += dt;
    this.place();
    this.gates.forEach((_, i) => {
      const to = i === this.next ? shade.copy(GOLD).multiplyScalar(1 + 0.35 * Math.sin(this.time * 5)) : shade.copy(i > this.next ? TEAL : DIM);
      if (i > this.next) to.multiplyScalar(1 / (1 + (i - this.next) * 0.25));
      const f = this.flash[i]! *= Math.exp(-3 * dt);
      to.lerp(white.copy(FLASH), Math.min(f, 1));
      this.glow.setXYZ(i, to.r, to.g, to.b);
    });
    this.glow.needsUpdate = true;
  }
}
