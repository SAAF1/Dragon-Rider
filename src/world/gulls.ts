import * as THREE from 'three/webgpu';
import { abs, attribute, positionGeometry, positionLocal, sin } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { AIR } from '../light/worldField';
import { HEED } from './folk';
import { rng } from './noise';

const WHITE = 0xe6e4dd, GREY = 0x8d959c, BLACK = 0x24262a, YELLOW = 0xc99a35, PINK = 0xb98d80;

/** A closed body from rings along +z: [z, half width, half height, middle height, colour]. */
function body(rings: readonly (readonly [number, number, number, number, number])[], sides = 9): THREE.BufferGeometry {
  const at: number[] = [], tint: number[] = [], index: number[] = [], c = new THREE.Color();
  rings.forEach(([z, w, h, y, colour], i) => {
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      at.push(Math.sin(a) * w, y + Math.cos(a) * h, z);
      // Grey back, white below
      c.set(colour === WHITE && Math.cos(a) > 0.45 && z < 0.09 && z > -0.2 ? GREY : colour);
      tint.push(c.r, c.g, c.b);
      if (i) index.push((i - 1) * sides + k, i * sides + k, i * sides + ((k + 1) % sides), (i - 1) * sides + k, i * sides + ((k + 1) % sides), (i - 1) * sides + ((k + 1) % sides));
    }
  });
  return shape(at, tint, index);
}
function shape(at: number[], tint: number[], index: number[], beat?: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
  g.setAttribute('beat', new THREE.Float32BufferAttribute(beat ?? new Float32Array(at.length / 3), 1));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

const TORSO = [[-0.27, 0.002, 0.004, 0.02, WHITE], [-0.24, 0.045, 0.01, 0.018, WHITE], [-0.16, 0.04, 0.03, 0.01, WHITE], [-0.06, 0.066, 0.06, 0, WHITE], [0.05, 0.07, 0.068, 0, WHITE], [0.13, 0.045, 0.05, 0.02, WHITE], [0.18, 0.034, 0.036, 0.045, WHITE], [0.225, 0.033, 0.034, 0.05, WHITE], [0.255, 0.014, 0.014, 0.043, WHITE], [0.262, 0.009, 0.012, 0.04, YELLOW], [0.31, 0.002, 0.004, 0.032, YELLOW]] as const;

function flying(): THREE.BufferGeometry {
  // Wing outline: [across, leading edge, trailing edge, colour]
  const span = [[0.04, 0.09, -0.07, GREY], [0.2, 0.13, -0.05, GREY], [0.36, 0.14, -0.02, GREY], [0.5, 0.08, -0.03, GREY], [0.6, 0.0, -0.07, BLACK], [0.68, -0.09, -0.11, BLACK]] as const, c = new THREE.Color();
  const wings = [1, -1].map((side) => {
    const at: number[] = [], tint: number[] = [], beat: number[] = [], index: number[] = [];
    span.forEach(([x, front, back, colour], i) => {
      for (const z of [front, (front + back) / 2, back]) {
        at.push(x * side, 0.035 + (z === (front + back) / 2 ? 0.012 : 0), z);
        beat.push(x);
        c.set(z === back && colour === GREY ? WHITE : colour);
        tint.push(c.r, c.g, c.b);
      }
      if (i) for (const k of [0, 1]) {
        const a = (i - 1) * 3 + k, b = i * 3 + k, quad = [a, b, b + 1, a, b + 1, a + 1];
        index.push(...(side > 0 ? quad.reverse() : quad));
      }
    });
    return shape(at, tint, index, beat);
  });
  return mergeGeometries([body(TORSO), ...wings]);
}
function standing(): THREE.BufferGeometry {
  const upright = body(TORSO.map(([z, w, h, y, colour]) => [z, w, h, y + (z > 0.1 ? (z - 0.1) * 0.5 : 0), colour] as const)).rotateX(-0.22).translate(0, 0.17, 0);
  const folded = [1, -1].map((side) => body([[-0.31, 0.004, 0.006, 0.02, BLACK], [-0.2, 0.014, 0.022, 0.02, BLACK], [-0.08, 0.02, 0.046, 0.018, GREY], [0.06, 0.018, 0.05, 0.02, GREY], [0.11, 0.004, 0.02, 0.022, GREY]], 6).translate(side * 0.058, 0, 0).rotateX(-0.2).translate(0, 0.175, 0));
  const legs = [1, -1].map((side) => { const g = new THREE.CylinderGeometry(0.005, 0.005, 0.12, 4).translate(side * 0.025, 0.06, 0.0); g.deleteAttribute('uv'); return shape([...g.attributes.position!.array], Array.from({ length: g.attributes.position!.count }, () => new THREE.Color(PINK).toArray()).flat(), [...g.index!.array]); });
  return mergeGeometries([upright, ...folded, ...legs]);
}

interface Gull { home: THREE.Vector3; at: THREE.Vector3; way: THREE.Vector3; heading: number; bank: number; perch: number; left: number; round: number; flap: number; phase: number; size: number; big: number }
const v = new THREE.Vector3(), to = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler(), m = new THREE.Matrix4(), s = new THREE.Vector3();
const PACE = 8.5;

/** Gulls that sit on posts and roofs, fly up when somebody comes too close or a dragon passes, circle over the drop and come back. */
export class Gulls extends THREE.Group {
  private readonly birds: Gull[];
  private readonly air: THREE.InstancedMesh;
  private readonly still: THREE.InstancedMesh;
  private readonly strokes: THREE.InstancedBufferAttribute;
  private readonly sideways: THREE.InstancedBufferAttribute;
  private readonly upward: THREE.InstancedBufferAttribute;
  private last = -1;
  private readonly random = rng(91);

  /** perches: places to stand on; without any, they stay up. over: the middles of their rounds, shared out among them. wide: how many times as wide their rounds are. big: how many times as large the birds are. dark: brown birds of prey, which show before cloud. */
  constructor(private readonly perches: readonly THREE.Vector3[], private readonly over: readonly THREE.Vector3[], count: number, private readonly wide = 1, private readonly big = 1, dark = false) {
    super();
    const { random } = this;
    this.sideways = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.upward = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.strokes = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2);
    const plain = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
    const beating = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
    if (dark) beating.color.set(0x4a3c30);
    const out = attribute<'float'>('beat', 'float'), stroke = attribute<'vec2'>('stroke', 'vec2');
    // The arm swings from the shoulder and the hand follows a little later
    const swing = sin(stroke.x).mul(stroke.y).mul(out).mul(0.75).add(sin(stroke.x.sub(0.9)).mul(stroke.y).mul(out.sub(0.36).max(0)).mul(1.1)).add(stroke.y.oneMinus().mul(out).mul(0.16));
    // Each bird has been put in its place by now, so the stroke is added along the bird's own right and up
    const right = attribute<'vec3'>('right', 'vec3'), up = attribute<'vec3'>('over', 'vec3');
    beating.positionNode = positionLocal.add(right.mul(positionGeometry.x.mul(abs(swing)).mul(-0.35))).add(up.mul(swing));
    this.air = new THREE.InstancedMesh(flying(), beating, count);
    this.air.geometry.setAttribute('stroke', this.strokes);
    for (const [name, axis] of [['right', this.sideways], ['over', this.upward]] as const) this.air.geometry.setAttribute(name, axis);
    this.still = new THREE.InstancedMesh(standing(), plain, count);
    for (const mesh of [this.air, this.still]) {
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      this.add(mesh);
    }
    this.birds = Array.from({ length: count }, (_, i) => {
      const sits = perches.length > 0 && i < count * 0.6, home = over[i % over.length]!, perch = sits ? this.free([]) : -1;
      return { home, at: (sits ? perches[perch]! : home.clone().add(new THREE.Vector3((random() - 0.5) * 50, random() * 14, (random() - 0.5) * 50))).clone(), way: new THREE.Vector3(1, 0, 0), heading: random() * 6.3, bank: 0, perch, left: 6 + random() * 40, round: random() * 6.3, flap: 0.3, phase: random() * 6, size: 0.95 + random() * 0.25, big };
    });
  }

  dispose(): void {
    for (const mesh of [this.air, this.still]) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
  }

  private free(birds: readonly Gull[]): number {
    const taken = birds.length ? birds : (this.birds ?? []);
    for (let i = 0; i < 12; i++) {
      const k = Math.floor(this.random() * this.perches.length);
      if (!taken.some((b) => b.perch === k)) return k;
    }
    return 0;
  }

  update(time: number, camera: THREE.Camera): void {
    const dt = this.last < 0 ? 0 : THREE.MathUtils.clamp(time - this.last, 0, 0.1);
    this.last = time;
    // Once a raid has scattered them, nobody looks for gulls far off
    const far = HEED.raid ? 130 : (420 + 280 * (this.wide - 1)) * this.big;
    this.visible = this.over.some((o) => camera.position.distanceTo(o) < far);
    if (!this.visible) return;
    let up = 0, down = 0;
    for (const b of this.birds) {
      this.live(b, dt);
      const sits = b.perch >= 0 && b.way.lengthSq() === 0;
      if (sits) this.still.setMatrixAt(down++, m.compose(b.at, q.setFromEuler(e.set(0, b.heading, 0)), s.setScalar(b.size)));
      else {
        this.strokes.setXY(up, b.phase, b.flap);
        m.compose(b.at, q.setFromEuler(e.set(-Math.asin(THREE.MathUtils.clamp(b.way.y / PACE, -0.7, 0.7)), b.heading, b.bank, 'YXZ')), s.setScalar(b.size * b.big * 1.05));
        this.sideways.setXYZ(up, m.elements[0], m.elements[1], m.elements[2]);
        this.upward.setXYZ(up, m.elements[4], m.elements[5], m.elements[6]);
        this.air.setMatrixAt(up++, m);
      }
    }
    this.air.count = up;
    this.still.count = this.over.some((o) => camera.position.distanceTo(o) < 130) ? down : 0; // a dot on a post
    for (const mesh of [this.air, this.still]) {
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
    this.strokes.needsUpdate = this.sideways.needsUpdate = this.upward.needsUpdate = true;
  }

  private live(b: Gull, dt: number): void {
    const { dragon, player } = HEED;
    const scared = (!!dragon && dragon.distanceTo(b.at) < 45) || (!!player && player.distanceTo(b.at) < 4.5) || HEED.raid;
    b.left -= dt;
    if (b.perch >= 0 && b.way.lengthSq() === 0) {
      if (this.random() < dt * 0.12) b.heading += (this.random() - 0.5) * 1.6;
      if (!scared && b.left > 0) return;
      // Off the edge, away from the rock
      b.perch = -1;
      b.left = 14 + this.random() * 26;
      b.way.copy(b.home).sub(b.at).setY(0).normalize().multiplyScalar(3).setY(2.2);
      b.heading = Math.atan2(b.way.x, b.way.z);
    }
    if (this.perches.length && b.perch < 0 && b.left < 0 && !scared) b.perch = this.free(this.birds);
    if (scared) b.perch = -1;
    if (b.perch >= 0) {
      to.copy(this.perches[b.perch]!);
      const far = to.distanceTo(b.at);
      if (far < 0.3) {
        b.at.copy(to);
        b.way.set(0, 0, 0);
        b.left = 12 + this.random() * 45;
        return;
      }
      to.sub(b.at).normalize().multiplyScalar(THREE.MathUtils.clamp(far * 0.9, 1.3, PACE));
      if (far > 9) to.y += 1.2;
    } else {
      const wide = (13 + b.size * 14) * this.wide;
      b.round += (dt * PACE) / wide;
      to.set(Math.cos(b.round), 0, Math.sin(b.round)).multiplyScalar(wide).add(b.home).add(v.set(0, Math.sin(b.round * 1.7 + b.size * 40) * 6 + b.size * 8, 0)).sub(b.at);
      to.multiplyScalar(PACE / Math.max(to.length(), 1));
    }
    const near = b.perch >= 0 ? 3.4 : 1.5;
    b.way.lerp(to, 1 - Math.exp(-near * dt));
    b.at.addScaledVector(b.way, dt);
    const heading = Math.atan2(b.way.x, b.way.z), turn = Math.atan2(Math.sin(heading - b.heading), Math.cos(heading - b.heading));
    b.heading += turn * (1 - Math.exp(-6 * dt));
    b.bank += (THREE.MathUtils.clamp(-turn * 4, -0.8, 0.8) - b.bank) * (1 - Math.exp(-4 * dt));
    // They beat hard to climb and to land, and otherwise hang in the wind with a stroke now and then
    const pace = b.way.length(), work = b.way.y > 0.9 || pace < 4.5 ? 1 : Math.sin(AIR.time.value * 0.8 + b.size * 50) > 0.55 ? 0.6 : 0.06;
    b.flap += (work - b.flap) * (1 - Math.exp(-5 * dt));
    b.phase += dt * (9 + 9 * b.flap);
  }
}
