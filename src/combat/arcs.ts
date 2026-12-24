import * as THREE from 'three/webgpu';
import { attribute, float, max, pow, smoothstep, vec3 } from 'three/tsl';
import type { Vec3 } from '../physics/flightModel';

type Float = THREE.Node<'float'>;
/** Most pieces of lightning drawn at once, over all arcs. */
const PIECES = 1500;
/** Half the width of the glow round a thread, in widths of the thread. */
const GLOW = 9;

interface Arc {
  /** Corner points, in the space of `on` if it has one. */
  points: Float32Array;
  /** Brightness of each point: forks grow weaker towards their ends. */
  light: Float32Array;
  on: THREE.Matrix4 | undefined;
  width: number; heat: number; born: number; life: number;
  /** Seconds that the air on its way goes on glowing, faint and violet. */
  linger: number;
  /** Flashes twice, as strokes from the sky do. */
  sky: boolean;
}

/** Corner of a piece, which of its ends, and which side of the thread. */
const CORNERS = [[0, 0, -1], [1, 0, 1], [2, 1, -1], [3, 1, 1]] as const;
const joints = Array.from({ length: 33 }, () => new THREE.Vector3()), edges = Array.from({ length: 33 }, () => new THREE.Vector3());
const a = new THREE.Vector3(), b = new THREE.Vector3(), way = new THREE.Vector3(), eyeWay = new THREE.Vector3(), corner = new THREE.Vector3();
const off = () => Math.random() - 0.5;

/** Lightning of every size in one draw: threads that crawl over wings and along the beam, and forks out of the clouds. Each lives for a moment only. */
export class Arcs {
  readonly object: THREE.Mesh;
  private readonly arcs: Arc[] = [];
  private readonly place = new THREE.BufferAttribute(new Float32Array(PIECES * 4 * 3), 3).setUsage(THREE.DynamicDrawUsage);
  /** Across the thread -1..1, brightness, and heat: 0 violet, 1 blue-white. */
  private readonly look = new THREE.BufferAttribute(new Float32Array(PIECES * 4 * 3), 3).setUsage(THREE.DynamicDrawUsage);

  constructor() {
    const shape = new THREE.BufferGeometry(), index: number[] = [];
    shape.setAttribute('position', this.place);
    shape.setAttribute('look', this.look);
    for (let i = 0; i < PIECES; i++) index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2);
    shape.setIndex(index);
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    // Adds its light and marks the pixel as shining, like the flames
    Object.assign(material, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, premultipliedAlpha: false });
    const look = attribute<'vec3'>('look', 'vec3'), across = look.x.abs(), light = look.y as Float, heat = look.z;
    const core = smoothstep(2.1 / GLOW, 0.5 / GLOW, across), round = pow(max(across.oneMinus(), 0), 2.6);
    const tint = vec3(0.36, 0.3, 1).mul(heat.oneMinus()).add(vec3(0.16, 0.46, 1).mul(heat));
    material.colorNode = tint.mul(round).mul(2.2).add(vec3(0.58, 0.8, 1).mul(core).mul(7)).mul(light);
    material.opacityNode = max(core, round.mul(0.35)).mul(light).min(1).mul(float(0.6));
    this.object = new THREE.Mesh(shape, material);
    this.object.frustumCulled = false;
    this.object.renderOrder = 6;
    this.object.visible = false;
  }

  clear(): void {
    this.arcs.length = 0;
    this.object.visible = false;
  }

  /**
   * A jagged thread from one point to another, with forks.
   * rough: how far it strays, as a share of its length. on: the matrix that carries it along, or nothing for the world.
   */
  strike(from: Vec3, to: Vec3, time: number, { width = 0.05, rough = 0.14, forks = 2, life = 0.09, heat = 1, light = 1, linger = 0, on, sky = false }: Partial<{ linger: number; width: number; rough: number; forks: number; life: number; heat: number; light: number; on: THREE.Matrix4; sky: boolean }> = {}): void {
    const long = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    const count = sky || long > 11 ? 33 : long > 2 || linger ? 17 : 9;
    const points = new Float32Array(count * 3), weak = new Float32Array(count);
    points.set([from.x, from.y, from.z]);
    points.set([to.x, to.y, to.z], (count - 1) * 3);
    // Halve every stretch and push its middle aside, less and less
    for (let step = count - 1, stray = long * rough; step > 1; step /= 2, stray *= 0.58) {
      for (let i = step / 2; i < count; i += step) for (let k = 0; k < 3; k++) points[i * 3 + k] = (points[(i - step / 2) * 3 + k]! + points[(i + step / 2) * 3 + k]!) / 2 + off() * stray * 2;
    }
    for (let i = 0; i < count; i++) weak[i] = light * (sky ? Math.min(1, (count - 1 - i) / 2) : 1 - 0.55 * (i / (count - 1))); // out of the sky it thins out to nothing, as it has no end that can be seen
    this.arcs.push({ points, light: weak, on, width, heat, born: time, life, linger, sky });
    for (let n = 0; n < forks; n++) {
      const i = 1 + Math.floor(Math.random() * (count - 3)), reach = (0.18 + Math.random() * 0.3) * long * (1 - i / count);
      a.fromArray(points, i * 3);
      way.set(to.x - from.x, to.y - from.y, to.z - from.z).normalize().multiplyScalar(0.9);
      way.x += off() * 1.7; way.y += off() * 1.7; way.z += off() * 1.7;
      b.copy(a).addScaledVector(way.normalize(), reach);
      this.strike(a.clone(), b, time, { width: width * 0.55, rough: rough * 1.2, forks: n === 0 && forks > 2 ? 1 : 0, life: life * 0.8, heat, light: light * 0.55, linger, sky, ...(on && { on }) });
    }
  }

  /** Once per frame, when everything has struck. */
  update(eye: THREE.Vector3, time: number): void {
    const { arcs, place, look } = this;
    let n = 0;
    for (let i = arcs.length - 1; i >= 0; i--) {
      const arc = arcs[i]!, age = time - arc.born;
      if (age > arc.life + arc.linger || age < -0.01) { arcs.splice(i, 1); continue; }
      const share = Math.min(Math.max(age, 0) / arc.life, 1), after = arc.linger ? 0.09 * Math.exp((-3.5 * Math.max(age - arc.life * 0.5, 0)) / arc.linger) : 0;
      const now = arc.sky ? Math.max(Math.exp(-share * 7), share > 0.34 ? 0.7 * Math.exp(-(share - 0.34) * 9) : 0) : Math.max(1 - share * share, after);
      const count = arc.light.length;
      for (let k = 0; k < count; k++) {
        const p = joints[k]!.fromArray(arc.points, k * 3);
        if (arc.on) p.applyMatrix4(arc.on);
      }
      for (let k = 0; k < count; k++) {
        // One thread and not a row of sticks: both pieces that meet at a corner share its edge
        way.subVectors(joints[Math.min(k + 1, count - 1)]!, joints[Math.max(k - 1, 0)]!);
        eyeWay.subVectors(eye, joints[k]!);
        // Never thinner than can be drawn, and never a broad band when it falls close by
        const away = eyeWay.length();
        edges[k]!.crossVectors(way, eyeWay).normalize().multiplyScalar(Math.max(Math.min(arc.width, away * 0.009), away * 0.0011) * GLOW);
      }
      for (let k = 0; k < count - 1 && n < PIECES; k++, n++) {
        for (const [c, end, s] of CORNERS) {
          corner.copy(joints[k + end]!).addScaledVector(edges[k + end]!, s);
          place.setXYZ(n * 4 + c, corner.x, corner.y, corner.z);
          look.setXYZ(n * 4 + c, s, arc.light[k + end]! * now, share < 1 ? arc.heat : 0);
        }
      }
    }
    this.object.visible = n > 0;
    this.object.geometry.setDrawRange(0, n * 6);
    if (n) place.needsUpdate = look.needsUpdate = true;
  }
}

