import * as THREE from 'three/webgpu';
import { FINE } from '../world/assets';

/**
 * Loose hair and the end of a scarf in the wind. A few chains of points are carried by the air that flows past; ribbons are drawn along them.
 * Everything is worked out relative to where it is fastened, so flying fast or being put somewhere else does not shake it.
 */

const POINTS = 8;
const GRAVITY = -9.8;
/** Most seconds worked out at a time. */
const STEP = 1 / 60;

/** Something to blow about. All places are Kael's own at rest: metres, feet at the origin, facing +z. */
export interface Loose {
  /** Where it is fastened, one chain each, and which way it leaves the body. */
  roots: { at: THREE.Vector3Tuple; way: THREE.Vector3Tuple }[];
  length: number;
  /** Ribbons drawn between the chains, and how wide each is, at the root and at the tip. */
  ribbons: number;
  /** How many of them are drawn unless the player has asked for the finest picture. */
  plain: number;
  width: [number, number];
  /** How readily the air takes it along, per second, and how wildly it flutters. */
  drag: number;
  flutter: number;
  colour: THREE.ColorRepresentation;
}

export const HAIR: Loose = {
  roots: [[-0.074, 1.522, -0.060], [-0.036, 1.512, -0.108], [0.036, 1.512, -0.108], [0.074, 1.522, -0.060]].map((at) => ({ at: at as THREE.Vector3Tuple, way: [at[0]! * 5, -0.55, -0.75] })),
  length: 0.33, ribbons: 176, plain: 64, width: [0.0085, 0.0016], drag: 9, flutter: 0.9, colour: 0x2b1d15,
};
export const SCARF: Loose = {
  roots: [{ at: [-0.030, 1.452, -0.108], way: [-0.1, -0.35, -0.9] }, { at: [0.034, 1.458, -0.108], way: [0.1, -0.3, -0.9] }],
  length: 0.46, ribbons: 1, plain: 1, width: [1, 1], drag: 6, flutter: 0.75, colour: 0x6b3529,
};

/** A round bar that hair and cloth cannot enter, from a to b in the world. */
export interface Bar { a: THREE.Vector3; b: THREE.Vector3; radius: number }
const bar = (radius: number): Bar => ({ a: new THREE.Vector3(), b: new THREE.Vector3(), radius });

/** Head, neck, shoulders and trunk of somebody, for loose hair to lie on. */
export class Frame {
  private readonly head = bar(0.105);
  private readonly neck = bar(0.066);
  private readonly shoulders = bar(0.088);
  private readonly trunk = bar(0.125);
  private readonly load = bar(0.15);
  readonly bars: readonly Bar[] = [this.head, this.neck, this.shoulders, this.trunk];
  private readonly bones: Record<'head' | 'neck' | 'upper_arm_L' | 'upper_arm_R' | 'spine_01' | 'spine_03', THREE.Object3D>;

  /** load: what hangs on the back. */
  constructor(body: THREE.Object3D, private readonly carried?: THREE.Object3D) {
    this.bones = Object.fromEntries(['head', 'neck', 'upper_arm_L', 'upper_arm_R', 'spine_01', 'spine_03'].map((name) => [name, body.getObjectByName(name)!])) as Frame['bones'];
    if (carried) this.bars = [...this.bars, this.load];
  }

  update(): readonly Bar[] {
    const { head, neck, shoulders, trunk, load, bones } = this;
    bones.head.getWorldPosition(neck.b);
    head.a.copy(neck.b).y += 0.09;
    head.b.copy(head.a);
    bones.neck.getWorldPosition(neck.a);
    bones.upper_arm_L.getWorldPosition(shoulders.a);
    bones.upper_arm_R.getWorldPosition(shoulders.b);
    bones.spine_01.getWorldPosition(trunk.a);
    bones.spine_03.getWorldPosition(trunk.b);
    if (this.carried) load.b.copy(this.carried.getWorldPosition(load.a));
    return this.bars;
  }
}

const closest = new THREE.Vector3(), length = new THREE.Vector3();
/** Move a point out of every bar. */
function outside(p: THREE.Vector3, bars: readonly Bar[]): void {
  for (const { a, b, radius } of bars) {
    length.copy(b).sub(a);
    const long = length.lengthSq(), share = long > 1e-9 ? THREE.MathUtils.clamp(closest.copy(p).sub(a).dot(length) / long, 0, 1) : 0;
    closest.copy(a).addScaledVector(length, share);
    const far = p.distanceTo(closest);
    if (far >= radius) continue;
    if (far < 1e-6) p.y += radius;
    else p.sub(closest).multiplyScalar(radius / far).add(closest);
  }
}

/** Metres per second from which the air has its full grip. Below, it hardly moves what gravity pulls down: in a breeze hair sways, it does not stand off. */
const FULL = 13;
const WAVE = 0.009;

const [flow, push, along, side, tip, home, other] = Array.from({ length: 7 }, () => new THREE.Vector3());
const back = new THREE.Matrix4();
const turn = new THREE.Quaternion();

class Chain {
  /** Relative to the root, along the world's axes. */
  readonly at = Array.from({ length: POINTS }, () => new THREE.Vector3());
  private readonly speed = Array.from({ length: POINTS }, () => new THREE.Vector3());
  readonly root = new THREE.Vector3();
  private readonly fixed: THREE.Vector3;
  private readonly way: THREE.Vector3;

  constructor(private readonly bone: THREE.Object3D, body: THREE.Object3D, from: Loose['roots'][number], private readonly loose: Loose, private readonly phase: number) {
    this.fixed = bone.worldToLocal(body.localToWorld(new THREE.Vector3(...from.at)));
    const [inBone, inBody] = [bone.getWorldQuaternion(new THREE.Quaternion()).invert(), body.getWorldQuaternion(turn)];
    this.way = new THREE.Vector3(...from.way).normalize().applyQuaternion(inBody).applyQuaternion(inBone);
    this.follow();
    this.at.forEach((p, i) => p.copy(along).multiplyScalar((loose.length * i) / (POINTS - 1)));
  }

  /** Find the root and the way it points now. */
  private follow(): void {
    this.root.copy(this.fixed);
    this.bone.localToWorld(this.root);
    along.copy(this.way).applyQuaternion(this.bone.getWorldQuaternion(turn));
  }

  /** air: metres per second past the body. */
  step(dt: number, time: number, air: THREE.Vector3, keepOut: readonly Bar[]): void {
    const { at, speed, loose } = this, link = loose.length / (POINTS - 1), rate = air.length(), grip = loose.drag * THREE.MathUtils.clamp(rate / FULL, 0.28, 1);
    this.follow();
    at[0]!.set(0, 0, 0);
    at[1]!.copy(along).multiplyScalar(link);
    side.crossVectors(air, THREE.Object3D.DEFAULT_UP).normalize();
    for (let i = 2; i < POINTS; i++) {
      const p = at[i]!, v = speed[i]!, out = i / (POINTS - 1);
      // Eddies run down its length: slow in a breeze, a fast shiver at speed
      const beat = time * (4 + rate * 0.75) - i * 0.95 + this.phase;
      const swirl = (Math.sin(beat) + 0.6 * Math.sin(beat * 1.71 + 2)) * rate * loose.flutter * out * 0.34;
      flow.copy(air).addScaledVector(side, swirl);
      flow.y += (Math.sin(beat * 0.83 + 1.3) + 0.5 * Math.sin(beat * 2.13)) * rate * loose.flutter * out * 0.24;
      push.copy(flow).sub(v).multiplyScalar(1 - Math.exp(-grip * dt));
      v.add(push);
      v.y += GRAVITY * dt;
      home.copy(p);
      p.addScaledVector(v, dt);
      // It does not stretch, and it does not enter the body. Either spoils the other a little, so they take turns
      for (let turns = 0; turns < 3; turns++) {
        outside(p.add(this.root), keepOut);
        p.sub(this.root);
        other.copy(p).sub(at[i - 1]!).setLength(link);
        p.copy(at[i - 1]!).add(other);
      }
      v.copy(p).sub(home).divideScalar(dt);
    }
  }
}

export class Windblown {
  readonly object: THREE.Mesh;
  private readonly chains: Chain[];
  private readonly strands: { share: number; spread: THREE.Vector3; length: number; wide: number; roll: number }[];
  private time = 0;

  /** Fasten it while the body still stands at rest. */
  constructor(private readonly body: THREE.Object3D, bone: THREE.Object3D, private readonly loose: Loose) {
    body.updateWorldMatrix(true, true);
    this.chains = loose.roots.map((root, i) => new Chain(bone, body, root, loose, i * 1.9));
    const cloth = loose.ribbons === 1;
    // The same hair every time, without a random number generator
    const chance = (n: number) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
    // Any number of them, counted from the first, lies evenly between the chains
    this.strands = Array.from({ length: loose.ribbons }, (_, i) => ({
      share: cloth ? 0.5 : (i * 0.618034 + 0.3) % 1, length: cloth ? 1 : 0.45 + 0.55 * chance(i + 60),
      spread: new THREE.Vector3(chance(i + 7) - 0.5, chance(i + 19) - 0.5, chance(i + 31) - 0.5).multiplyScalar(0.07), wide: 0.6 + 0.8 * chance(i + 43), roll: Math.PI * chance(i + 71),
    }));
    const geometry = new THREE.BufferGeometry(), count = loose.ribbons * POINTS * 2, index: number[] = [];
    for (const name of ['position', 'normal']) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
    for (let r = 0; r < loose.ribbons; r++) for (let i = 0; i < POINTS - 1; i++) {
      const a = (r * POINTS + i) * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geometry.setIndex(index);
    this.object = new THREE.Mesh(geometry, new THREE.MeshStandardNodeMaterial({ color: loose.colour, roughness: cloth ? 0.95 : 0.6, side: THREE.DoubleSide }));
    this.object.name = cloth ? 'scarf_end' : 'loose_hair';
    this.object.frustumCulled = false; // it is never where its bounds say
    body.add(this.object);
  }

  /** air: metres per second at which the air moves past the body, in the world. */
  update(dt: number, air: THREE.Vector3, keepOut: readonly Bar[]): void {
    const steps = Math.min(Math.ceil(dt / STEP), 4);
    for (let n = 0; n < steps; n++) {
      const part = Math.min(dt / steps, STEP);
      this.time += part;
      for (const chain of this.chains) chain.step(part, this.time, air, keepOut);
      if (this.strands.length === 1) this.spread();
    }
    this.draw(keepOut);
  }

  /** Woven cloth keeps its width: draw its two edges together or push them apart, more softly towards the free end. */
  private spread(): void {
    const [a, b] = [this.chains[0]!, this.chains[1]!], wide = a.root.distanceTo(b.root);
    for (let i = 1; i < POINTS; i++) {
      side.copy(b.at[i]!).add(b.root).sub(a.at[i]!).sub(a.root);
      const now = Math.max(side.length(), 1e-4), off = ((now - wide * (1 + (0.35 * i) / POINTS)) / now) * 0.4;
      a.at[i]!.addScaledVector(side, off);
      b.at[i]!.addScaledVector(side, -off);
    }
  }

  private draw(keepOut: readonly Bar[]): void {
    const drawn = FINE.reach > 1 ? this.strands.length : this.loose.plain;
    this.object.geometry.setDrawRange(0, drawn * (POINTS - 1) * 6);
    const { chains, loose, object } = this, position = object.geometry.attributes.position as THREE.BufferAttribute, normal = object.geometry.attributes.normal as THREE.BufferAttribute;
    this.body.updateWorldMatrix(true, false);
    back.copy(this.body.matrixWorld).invert();
    const cloth = this.strands.length === 1;
    this.strands.forEach((strand, r) => {
      if (r >= drawn) return;
      const place = strand.share * (chains.length - 1), low = Math.min(Math.floor(place), chains.length - 2), mix = place - low;
      const [a, b] = [chains[low]!, chains[low + 1]!];
      for (let i = 0; i < POINTS; i++) {
        const out = i / (POINTS - 1), first = (r * POINTS + i) * 2;
        if (cloth) {
          home.copy(a.at[i]!).add(a.root);
          tip.copy(b.at[i]!).add(b.root);
        } else {
          // Shorter hairs end part of the way along the chain
          const spot = out * strand.length * (POINTS - 1), j = Math.min(Math.floor(spot), POINTS - 2), t = spot - j;
          const point = (chain: Chain, into: THREE.Vector3) => into.copy(chain.at[j]!).lerp(chain.at[j + 1]!, t).add(chain.root);
          point(a, home).lerp(point(b, tip), mix).addScaledVector(strand.spread, out * (0.4 + out));
          // No hair is a ruler: each waves a little in its own way
          home.x += Math.sin(out * 7 + strand.roll * 5) * out * WAVE;
          home.z += Math.cos(out * 6 + strand.roll * 9) * out * WAVE;
          // Between two locks to either side of the neck lies the neck
          outside(home, keepOut);
          along.copy(a.at[j + 1]!).sub(a.at[j]!);
          // Every lock is turned its own way, or all would vanish when seen edge on
          side.crossVectors(along.normalize(), THREE.Object3D.DEFAULT_UP).normalize().applyAxisAngle(along, strand.roll + out * 1.5).multiplyScalar(((loose.width[0] * (1 - out) + loose.width[1] * out) * strand.wide) / 2);
          tip.copy(home).add(side);
          home.sub(side);
        }
        home.applyMatrix4(back);
        tip.applyMatrix4(back);
        position.setXYZ(first, home.x, home.y, home.z);
        position.setXYZ(first + 1, tip.x, tip.y, tip.z);
      }
      // Facing: across the ribbon and along it
      for (let i = 0; i < POINTS; i++) {
        const here = (r * POINTS + i) * 2, next = (r * POINTS + Math.min(i + 1, POINTS - 1)) * 2, last = (r * POINTS + Math.max(i - 1, 0)) * 2;
        side.fromBufferAttribute(position, here + 1).sub(home.fromBufferAttribute(position, here));
        along.fromBufferAttribute(position, next).sub(home.fromBufferAttribute(position, last));
        side.cross(along).normalize();
        normal.setXYZ(here, side.x, side.y, side.z);
        normal.setXYZ(here + 1, side.x, side.y, side.z);
      }
    });
    position.needsUpdate = normal.needsUpdate = true;
  }
}
