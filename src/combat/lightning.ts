import * as THREE from 'three/webgpu';
import { callDown } from '../light/fires';
import { float, instancedBufferAttribute, mix, uv, varying, vec3 } from 'three/tsl';
import { shines } from '../rendering/behind';
import type { Vec3 } from '../physics/flightModel';

/** How a stroke looks. arms: how many branches leave it. rough: how far it strays, as a share of its length. */
export interface Stroke { width: number; life: number; arms: number; rough: number; bright: number; /** It dies out in the air instead of striking something. */ loose?: boolean }
export const SKY_BOLT: Stroke = { width: 1.5, life: 0.75, arms: 7, rough: 0.09, bright: 26 };
export const ARC: Stroke = { width: 0.07, life: 0.13, arms: 1, rough: 0.2, bright: 12 };
/** Most pieces drawn at once, and how often a living stroke finds a new way, in seconds. */
const ROOM = 1800, JITTER = 0.05;
/** Points to either side that say where a stroke goes on the whole. */
const ROUGHLY = 9;

type V4 = THREE.Node<'vec4'>;
interface Living extends Stroke { from: THREE.Vector3; to: THREE.Vector3; age: number; seed: number; drawn: number; points: THREE.Vector3[][] }
const a = new THREE.Vector3(), b = new THREE.Vector3(), n = new THREE.Vector3();

/** A crooked way from one point to another: halved again and again, each middle pushed aside by less. */
export function crooked(from: THREE.Vector3, to: THREE.Vector3, rough: number, halvings: number, random: () => number): THREE.Vector3[] {
  let way = [from.clone(), to.clone()], push = from.distanceTo(to) * rough;
  for (let k = 0; k < halvings; k++, push *= 0.54) {
    way = way.flatMap((p, i) => {
      const next = way[i + 1];
      if (!next) return [p];
      return [p, p.clone().lerp(next, 0.4 + random() * 0.2).add(n.set(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(push * 2))];
    });
  }
  return way;
}

/**
 * Bend every piece that is long for how near it is, until none looks like a straight stick.
 * least: pieces shorter than this would be wider than long, and show their corners.
 */
export function refined(way: THREE.Vector3[], eye: THREE.Vector3, rough: number, random: () => number, most = 420, least = 0.12): THREE.Vector3[] {
  for (let round = 0, before = 0; way.length !== before && round < 9 && way.length < most; round++) {
    before = way.length;
    way = way.flatMap((p, i) => {
      const next = way[i + 1];
      if (!next) return [p];
      const long = p.distanceTo(next), middle = p.clone().lerp(next, 0.4 + random() * 0.2);
      if (long < Math.max(least, middle.distanceTo(eye) * 0.03)) return [p];
      return [p, middle.add(n.set(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(long * Math.min(rough * 3.4, 0.4)))];
    });
  }
  return way;
}

/** Every stroke of lightning in the picture, in one draw. Ribbons that always face the eye. */
export class Lightning {
  readonly object: THREE.Mesh;
  private readonly strokes: Living[] = [];
  private readonly shape = new THREE.InstancedBufferGeometry();
  /** Both ends of each piece with their heat, and the edge that each end shares with the piece next to it. */
  private readonly ends = [0, 1, 2, 3].map(() => new THREE.InstancedBufferAttribute(new Float32Array(ROOM * 4), 4));
  private readonly eye = new THREE.Vector3();
  private readonly edge = [new THREE.Vector4(), new THREE.Vector4()];

  constructor() {
    const plane = new THREE.PlaneGeometry(1, 1), { shape } = this;
    shape.index = plane.index;
    for (const name of ['position', 'uv']) shape.setAttribute(name, plane.getAttribute(name));
    shape.instanceCount = 0;
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    const [first, last, here, there] = this.ends.map((e) => instancedBufferAttribute<'vec4'>(e, 'vec4')) as [V4, V4, V4, V4], place = mix(first, last, uv().y) as V4;
    material.positionNode = place.xyz.add(mix(here.xyz, there.xyz, uv().y).mul(uv().x.sub(0.5).mul(2)));
    const across = uv().x.sub(0.5).abs().mul(2), heat = varying(place.w);
    // A white wire in a wide blue glow
    const wire = float(1).sub(across.mul(5.5)).clamp(0, 1), glow = float(1).sub(across).pow(3);
    shines(material, vec3(0.7, 0.86, 1).mul(wire.mul(1.4)).add(vec3(0.1, 0.3, 1).mul(glow.mul(0.34))).mul(heat));
    this.object = new THREE.Mesh(shape, material);
    this.object.frustumCulled = false;
    this.object.renderOrder = 6;
    this.object.visible = false;
  }

  get busy(): boolean {
    return this.strokes.length > 0;
  }

  strike(from: Vec3, to: Vec3, look: Stroke = SKY_BOLT): void {
    this.strokes.push({ ...look, from: new THREE.Vector3(from.x, from.y, from.z), to: new THREE.Vector3(to.x, to.y, to.z), age: 0, seed: Math.random() * 1e4, drawn: -1, points: [] });
    if (this.strokes.length > 26) this.strokes.shift();
    // One that comes out of the sky lights the whole sky
    if (Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) > 300) callDown(this.strokes.at(-1)!.from, this.strokes.at(-1)!.to, false, Math.min(look.width / SKY_BOLT.width, 1) ** 2);
  }

  clear(): void {
    this.strokes.length = 0;
    this.object.visible = false;
  }

  private find(s: Living): void {
    const long = s.from.distanceTo(s.to), random = Math.random, main = crooked(s.from, s.to, s.rough, long > 60 ? 7 : 3, random);
    s.points = [main];
    for (let k = 0; k < s.arms; k++) {
      const start = main[Math.floor((0.12 + 0.75 * random()) * main.length)]!, way = b.copy(s.to).sub(s.from).normalize();
      const end = start.clone().addScaledVector(way, long * (0.08 + random() * 0.16)).add(n.set(random() - 0.5, random() - 0.35, random() - 0.5).multiplyScalar(long * 0.3));
      s.points.push(crooked(start, end, s.rough * 1.3, long > 60 ? 4 : 2, random));
    }
    s.points = s.points.map((way, i) => refined(way, this.eye, s.rough, random, i ? 120 : 420, s.width * (i ? 4 : 6)));
  }

  draw(camera: THREE.Camera, dt: number): void {
    const { strokes, object, eye, edge, ends } = this;
    eye.setFromMatrixPosition(camera.matrixWorld);
    let i = 0;
    for (let k = strokes.length - 1; k >= 0; k--) {
      const s = strokes[k]!;
      s.age += dt;
      if (s.age > s.life) { strokes.splice(k, 1); continue; }
      const turn = Math.floor(s.age / JITTER);
      if (turn !== s.drawn) { s.drawn = turn; this.find(s); }
      // It flickers twice and dies away
      const share = s.age / s.life, power = s.bright * (1 - share) ** 1.6 * (0.55 + 0.45 * Math.abs(Math.sin(s.age * 31 + s.seed)));
      s.points.forEach((way, arm) => {
        const most = way.length - 1;
        for (let q = 0; q <= most && i < ROOM; q++) {
          // Two pieces that meet share an edge, so that there is no notch at the corner, and the last one runs out into a point
          const p = way[q]!, left = 1 - q / most, fades = arm || s.loose ? left : 1, now = edge[q % 2]!, before = edge[(q + 1) % 2]!;
          // Square to where the stroke goes on the whole, as its glow is broader than its smallest kinks are long
          n.subVectors(way[Math.min(q + ROUGHLY, most)]!, way[Math.max(q - ROUGHLY, 0)]!);
          a.crossVectors(n, b.subVectors(eye, p)).normalize();
          if (q && a.x * before.x + a.y * before.y + a.z * before.z < 0) a.negate();
          a.multiplyScalar(s.width * (arm ? 0.5 * left + 0.12 : fades) * Math.min(1, left / 0.12) * Math.max(1, b.length() / 420) * 2.5);
          // Where it comes at the eye many pieces lie behind each other, and each must give the less light
          const seen = Math.sqrt(Math.max(1 - (n.dot(b) / Math.max(n.length() * b.length(), 1e-6)) ** 2, 0));
          now.set(a.x, a.y, a.z, power * Math.max(seen, 0.06) * (arm ? 0.6 * left : fades));
          if (!q) continue;
          const o = way[q - 1]!;
          ends[0]!.setXYZW(i, o.x, o.y, o.z, before.w);
          ends[1]!.setXYZW(i, p.x, p.y, p.z, now.w);
          ends[2]!.setXYZW(i, before.x, before.y, before.z, 0);
          ends[3]!.setXYZW(i++, now.x, now.y, now.z, 0);
        }
      });
    }
    this.shape.instanceCount = i;
    object.visible = i > 0;
    if (i) for (const e of ends) e.needsUpdate = true;
  }
}
