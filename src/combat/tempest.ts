import * as THREE from 'three/webgpu';
import { attribute, clamp, float, max, mix, mx_noise_float, pow, smoothstep, uniform, vec3 } from 'three/tsl';
import type { Vec3 } from '../physics/flightModel';
import type { Arcs } from './arcs';

type Float = THREE.Node<'float'>;
const STEPS = 40;
/** Metres of glow on either side of the beam: at the mouth, and at its far end. */
const NARROW = 0.42, WIDE = 3.1;

const from = new THREE.Vector3(), to = new THREE.Vector3(), way = new THREE.Vector3(), side = new THREE.Vector3(), eyeWay = new THREE.Vector3(), at = new THREE.Vector3(), beside = new THREE.Vector3();

/** Tempest-Fire: a river of blue-white light with lightning winding round it. One draw, and the threads go into the shared arcs. */
export class TempestBeam {
  readonly object: THREE.Mesh;
  private readonly clock = uniform(0);
  /** 0..1: how far the beam has come alive. It grows out of the mouth, and dies from the mouth outwards. */
  private readonly power = uniform(0);
  private readonly head = uniform(0);
  private readonly tail = uniform(0);
  private readonly place = new THREE.BufferAttribute(new Float32Array((STEPS + 1) * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly look: THREE.BufferAttribute;
  private long = 0;
  private threads = 0;
  private readonly end = new THREE.Vector3();

  constructor(private readonly arcs: Arcs) {
    const shape = new THREE.BufferGeometry(), index: number[] = [], look = new Float32Array((STEPS + 1) * 2 * 3);
    for (let i = 0; i < STEPS; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    this.look = new THREE.BufferAttribute(look, 3).setUsage(THREE.DynamicDrawUsage);
    shape.setAttribute('position', this.place);
    shape.setAttribute('look', this.look);
    shape.setIndex(index);
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    Object.assign(material, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, premultipliedAlpha: false });
    // Across -1..1, metres along, and share of the way
    const place = attribute<'vec3'>('look', 'vec3'), along = place.y as Float, share = place.z as Float;
    const rush = along.mul(0.1).sub(this.clock.mul(15));
    const sway = mx_noise_float(vec3(rush.mul(0.55), this.clock.mul(3), 3)).mul(0.17).add(mx_noise_float(vec3(rush.mul(1.6), this.clock.mul(7), 8)).mul(0.08)).mul(smoothstep(0, 14, along));
    const across = place.x.add(sway).toVar();
    // Filaments run along the edge and tear off it
    const strands = mx_noise_float(vec3(rush.mul(1.1), across.mul(5.5), this.clock.mul(2.2))).mul(0.6).add(mx_noise_float(vec3(rush.mul(2.7), across.mul(11), this.clock.mul(3.1).add(5))).mul(0.4)).toVar();
    const pulse = mx_noise_float(vec3(rush.mul(0.8), 1.5, 0)).mul(0.35).add(1);
    const reach = across.abs().add(strands.mul(0.3).mul(smoothstep(0.03, 0.4, across.abs())));
    const core = smoothstep(0.15, 0.03, reach).mul(pulse), sheath = pow(max(reach.oneMinus(), 0), 2.6).mul(strands.mul(0.9).add(0.75).max(0));
    // Threads of light on the rim, as if it were frayed
    const fray = smoothstep(0.78, 0.98, strands.abs().oneMinus()).mul(smoothstep(0.75, 0.2, across.abs()));
    const alive = this.power.mul(smoothstep(this.head, this.head.mul(0.93).sub(2), along)).mul(smoothstep(this.tail.sub(8), this.tail, along)).mul(smoothstep(1, 0.82, share).mul(0.8).add(0.2));
    const glow = vec3(0.86, 0.95, 1).mul(core).mul(8).add(vec3(0.1, 0.4, 1).mul(sheath).mul(3.1)).add(vec3(0.35, 0.62, 1).mul(fray).mul(2.2));
    material.colorNode = glow.mul(alive);
    material.opacityNode = clamp(core.add(sheath.mul(0.55)).add(fray.mul(0.3)), 0, 1).mul(alive).mul(mix(float(0.85), float(0.5), share));
    this.object = new THREE.Mesh(shape, material);
    this.object.frustumCulled = false;
    this.object.renderOrder = 6;
    this.object.visible = false;
  }

  clear(): void {
    this.power.value = this.head.value = this.tail.value = 0;
    this.object.visible = false;
  }

  /** Once per frame. on: the beam pours out. Returns how brightly it shines, 0..1. */
  update(on: boolean, mouth: Vec3, aim: Vec3, reach: number, eye: THREE.Vector3, time: number, dt: number): number {
    const { power, head, tail } = this;
    this.clock.value = time % 1000;
    if (on) {
      if (power.value < 0.05 || tail.value > 0) head.value = tail.value = 0;
      power.value = Math.min(1, power.value + dt * 9);
      head.value = Math.min(head.value + dt * 620, reach + 12);
      this.long = reach;
    } else {
      // Let go: the last of it runs out along its way
      tail.value += dt * 420;
      power.value = Math.max(0, power.value - dt * 3.2);
    }
    const alive = power.value > 0.01 && tail.value < this.long;
    this.object.visible = alive;
    if (!alive) { power.value = 0; return 0; }
    from.copy(mouth as THREE.Vector3);
    way.copy(aim as THREE.Vector3).normalize();
    this.end.copy(from).addScaledVector(way, this.long);
    for (let i = 0; i <= STEPS; i++) {
      // Closer together near the mouth, where the eye is
      const share = (i / STEPS) ** 1.7;
      at.copy(from).addScaledVector(way, share * this.long);
      side.crossVectors(way, eyeWay.subVectors(eye, at));
      const wide = NARROW + (WIDE - NARROW) * Math.min(1, share * this.long / 55) ** 0.75;
      side.normalize().multiplyScalar(wide);
      this.place.setXYZ(i * 2, at.x - side.x, at.y - side.y, at.z - side.z);
      this.place.setXYZ(i * 2 + 1, at.x + side.x, at.y + side.y, at.z + side.z);
      this.look.setXYZ(i * 2, -1, share * this.long, share);
      this.look.setXYZ(i * 2 + 1, 1, share * this.long, share);
    }
    this.place.needsUpdate = this.look.needsUpdate = true;
    if (!on) return power.value;
    // Threads leap off it and come back further on
    for (this.threads += dt * 85; this.threads >= 1; this.threads--) {
      const start = Math.random() ** 1.6 * Math.max(this.long - 8, 1), leap = 6 + Math.random() * 20, last = Math.min(start + leap, this.long), away = Math.random() < 0.3;
      if (start > head.value) continue;
      beside.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).cross(way).normalize();
      at.copy(from).addScaledVector(way, start).addScaledVector(beside, 0.3);
      to.copy(from).addScaledVector(way, last).addScaledVector(beside, away ? 1.5 + Math.random() * 6 : 0.7);
      this.arcs.strike(at, to, time, { width: 0.014 + 0.0008 * start, rough: 0.2, forks: away ? 3 : 1, life: 0.05 + Math.random() * 0.07, light: 0.45 + 0.3 * Math.min(start / 30, 1) });
    }
    return power.value;
  }
}
