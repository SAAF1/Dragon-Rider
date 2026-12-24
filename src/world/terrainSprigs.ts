import * as THREE from 'three/webgpu';
import { rng } from './noise';

/** Where each picture lies in terrain_sprigs, in pixels of 2048: x, y, width, height. Matches SPRIGS in sprigs.py. */
export const SPRIG = {
  spray_a: [0, 0, 512, 512], spray_b: [512, 0, 512, 512], shrub_a: [0, 512, 512, 512], shrub_b: [512, 512, 512, 512],
  fern_a: [1024, 0, 256, 1024], fern_b: [1280, 0, 256, 1024], bark: [1536, 0, 512, 1024],
  heather_a: [0, 1024, 256, 512], heather_b: [256, 1024, 256, 512],
  cream: [512, 1024, 256, 256], pink: [768, 1024, 256, 256], daisy: [1024, 1024, 256, 256], clover: [1280, 1024, 256, 256],
} as const;
type Sprig = keyof typeof SPRIG;
const SHEET = 2048;

/** What a corner of a plant is made of. */
export const LEAF = 0, WOOD = 1, HEAD = 2;

type V3 = THREE.Vector3;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const UP = v(0, 1, 0);

/** Collects cards and branches into one mesh. trait: how freely it moves, how much light it gets, what it is, and its tone. */
class Shape {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly map: number[] = [];
  private readonly trait: number[] = [];
  private readonly index: number[] = [];

  corner(p: V3, n: V3, u: number, w: number, trait: readonly [number, number, number, number]): number {
    this.position.push(p.x, p.y, p.z);
    this.normal.push(n.x, n.y, n.z);
    this.map.push(u / SHEET, w / SHEET);
    this.trait.push(...trait);
    return this.position.length / 3 - 1;
  }

  /** A strip along a path, showing a picture from its stalk to its tip. lit gives normal, movement and light at a point. */
  strip(sprig: Sprig, path: V3[], side: V3, wide: number, tone: number, lit: (p: V3, t: number) => [V3, number, number], kind = LEAF): void {
    const [x, y, w, h] = SPRIG[sprig];
    path.forEach((p, i) => {
      const t = i / (path.length - 1);
      for (const s of [-0.5, 0.5]) {
        const at = p.clone().addScaledVector(side, s * wide);
        const [n, flex, light] = lit(at, t);
        const c = this.corner(at, n, x + (s + 0.5) * w, y + (1 - t) * h, [flex, light, kind, tone]);
        if (i && s > 0) this.index.push(c - 3, c - 2, c - 1, c - 1, c - 2, c);
      }
    });
  }

  /** A quad from four corners: two at the foot, two at the top. */
  face(a: number, b: number, c: number, d: number): void {
    this.index.push(a, b, c, c, b, d);
  }

  /** A round branch through points, thinning from one radius to another. sides must be even. */
  branch(path: V3[], from: number, to: number, sides: number, random: () => number, light: (p: V3) => number): void {
    const [x, y, w, h] = SPRIG.bark;
    const shift = random() * w * 0.4;
    const span = Math.min(w * 0.6, 40 + from * w * 14);
    let last = -1;
    path.forEach((p, i) => {
      const t = i / (path.length - 1), r = from + (to - from) * t;
      const along = path[Math.min(i + 1, path.length - 1)]!.clone().sub(path[Math.max(i - 1, 0)]!).normalize();
      const a = along.clone().cross(Math.abs(along.y) > 0.9 ? v(1, 0, 0) : UP).normalize(), b = along.clone().cross(a);
      const ring = this.position.length / 3;
      for (let k = 0; k <= sides; k++) {
        const angle = (k / sides) * Math.PI * 2;
        const n = a.clone().multiplyScalar(Math.cos(angle)).addScaledVector(b, Math.sin(angle));
        // The bark's picture is mirrored half way round, so it meets itself.
        this.corner(p.clone().addScaledVector(n, r), n, x + 4 + shift + Math.abs((k / sides) * 2 - 1) * span, y + 4 + (1 - t) * (h - 8), [p.y * p.y * 0.12, light(p), WOOD, 0.5]);
        if (last >= 0 && k) this.index.push(last + k - 1, last + k, ring + k - 1, ring + k - 1, last + k, ring + k);
      }
      last = ring;
    });
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.map, 2));
    g.setAttribute('trait', new THREE.Float32BufferAttribute(this.trait, 4));
    g.setIndex(this.index);
    return g;
  }
}

/** Points along a bent line. */
function curve(from: V3, direction: V3, length: number, steps: number, lift: number, wobble: number, random: () => number): V3[] {
  const d = direction.clone().normalize(), p = from.clone(), out = [p.clone()];
  for (let i = 0; i < steps; i++) {
    d.add(v((random() - 0.5) * wobble, lift / steps + (random() - 0.5) * wobble * 0.5, (random() - 0.5) * wobble)).normalize();
    p.addScaledVector(d, length / steps);
    out.push(p.clone());
  }
  return out;
}

/** A leafy card growing from a point, turned at random about its own length. */
function hang(shape: Shape, sprig: Sprig, at: V3, direction: V3, size: number, random: () => number, lit: (p: V3, t: number) => [V3, number, number]): void {
  const side = direction.clone().cross(v(random() - 0.5, random() - 0.5, random() - 0.5)).normalize();
  shape.strip(sprig, [at.clone().addScaledVector(direction, -size * 0.12), at.clone().addScaledVector(direction, size * 0.88)], side, size, random(), lit);
}

/**
 * A broad tree one unit tall, like the ones on the arches of plate 09: a leaning trunk that divides low into heavy
 * limbs, under a wide, layered crown. The simple version has the same limbs with fewer, larger sprays.
 */
export function treeShape(seed: number, simple: boolean): THREE.BufferGeometry {
  const random = rng(seed), shape = new Shape();
  const crown = v(0, 0.62, 0);
  // Leaves are lit by which side of the crown they are on, and shaded by the leaves outside and above them.
  const lit = (p: V3, t = 1): [V3, number, number] => {
    const out = p.clone().sub(crown).divide(v(0.47, 0.36, 0.47)), deep = Math.min(out.length(), 1.15);
    const n = out.clone().multiplyScalar(0.8).add(v(0, 0.45, 0)).normalize();
    return [n, 0.05 + p.y * p.y * 0.12 + t * 0.08, THREE.MathUtils.clamp(0.16 + deep ** 1.7 * 0.62 + (p.y - 0.62) * 0.75, 0.13, 1.15)];
  };
  const bark = (p: V3) => THREE.MathUtils.clamp(1.05 - p.y * 1.1, 0.35, 1);
  const lean = random() * Math.PI * 2;
  const trunk = curve(v(0, -0.05, 0), v(Math.cos(lean) * 0.22, 1, Math.sin(lean) * 0.22), 0.36, 4, 0.1, 0.22, random);
  shape.branch(trunk, 0.036, 0.024, simple ? 4 : 10, random, bark);
  // Roots spread at the foot.
  if (!simple) {
    for (let k = 0; k < 5; k++) {
      const a = (k + random() * 0.6) * 1.2566;
      shape.branch([v(Math.cos(a) * 0.012, 0.055, Math.sin(a) * 0.012), v(Math.cos(a) * 0.04, 0.012, Math.sin(a) * 0.04), v(Math.cos(a) * 0.085, -0.02, Math.sin(a) * 0.085)], 0.022, 0.006, 4, random, bark);
    }
  }
  const limbs = 6;
  const spray = (at: V3, along: V3, size: number, i: number) => {
    const out = at.clone().sub(crown).normalize();
    const d = along.clone().multiplyScalar(0.5).add(out.multiplyScalar(0.75)).add(v(random() - 0.5, random() * 0.55 - 0.1, random() - 0.5).multiplyScalar(1.15)).normalize();
    const tall = size * (0.8 + random() * 0.45);
    if (!simple || i % 3 === 0) hang(shape, random() < 0.5 ? 'spray_a' : 'spray_b', at, d, simple ? tall * 1.62 : tall, random, lit);
  };
  let count = 0;
  for (let k = 0; k < limbs; k++) {
    const leader = k === limbs - 1;
    const a = (k + random() * 0.55) * ((Math.PI * 2) / (limbs - 1)), start = trunk[leader ? 4 : 2 + (k % 3)]!;
    const rise = leader ? 2.2 : 0.55 + random() * 0.55;
    const limb = curve(start, v(Math.cos(a), rise, Math.sin(a)), leader ? 0.44 : 0.42 + random() * 0.09, 6, leader ? 0.4 : 0.25, 0.42, random);
    shape.branch(simple ? [limb[0]!, limb[2]!, limb[4]!, limb[6]!] : limb, 0.019, 0.004, simple ? 4 : 6, random, bark);
    for (let j = 0; j < 5; j++) {
      const at = limb[2 + j]!;
      const forward = limb[Math.min(3 + j, 6)]!.clone().sub(limb[1 + j]!).normalize();
      const side = forward.clone().cross(UP).normalize().multiplyScalar(j % 2 ? 1 : -1);
      const twig = curve(at, forward.clone().multiplyScalar(0.5).add(side).add(v(0, 0.35 + random() * 0.5, 0)), 0.16 + random() * 0.08, 3, 0.2, 0.4, random);
      if (!simple) shape.branch([twig[0]!, twig[1]!, twig[3]!], 0.007, 0.002, 4, random, bark);
      const along = twig[3]!.clone().sub(twig[1]!).normalize();
      for (const [spot, n] of [[twig[1]!, 2], [twig[2]!, 4], [twig[3]!, 5]] as const) for (let c = 0; c < n; c++) spray(spot, along, 0.155, count++);
    }
    for (let c = 0; c < 6; c++) spray(limb[6]!, limb[6]!.clone().sub(limb[5]!).normalize(), 0.17, count++);
  }
  return shape.build();
}

/** A low, dense bush one unit tall and a little wider. */
export function shrubShape(seed: number): THREE.BufferGeometry {
  const random = rng(seed), shape = new Shape(), middle = v(0, 0.4, 0);
  const lit = (p: V3, t: number): [V3, number, number] => {
    const out = p.clone().sub(middle).divide(v(0.62, 0.6, 0.62));
    return [out.clone().add(v(0, 0.5, 0)).normalize(), p.y * 0.14 + t * 0.05, THREE.MathUtils.clamp(0.14 + out.length() ** 1.5 * 0.7 + (p.y - 0.4) * 0.5, 0.12, 1.15)];
  };
  for (let k = 0; k < 44; k++) {
    const a = k * 2.39996, high = 1 - (k + 0.5) / 44, level = Math.sqrt(1 - high * high);
    const d = v(Math.cos(a) * level, high * 1.05 + 0.12, Math.sin(a) * level).normalize();
    const away = 0.16 + random() * 0.36;
    hang(shape, k % 2 ? 'shrub_a' : 'shrub_b', v(d.x * away, d.y * away * 0.95 + 0.02, d.z * away), d, 0.4 + random() * 0.18, random, lit);
  }
  return shape.build();
}

/** Arching fronds from one crown, about one unit across and half as tall. */
export function fernShape(seed: number): THREE.BufferGeometry {
  const random = rng(seed), shape = new Shape();
  const fronds = 13;
  for (let k = 0; k < fronds; k++) {
    const a = k * 2.39996 + random() * 0.4, inner = k / fronds, length = 0.75 - inner * 0.22 + random() * 0.12;
    const out = v(Math.cos(a), 0, Math.sin(a)), side = v(-Math.sin(a), 0, Math.cos(a));
    const path = [0, 0.3, 0.6, 0.82, 1].map((t) => {
      const angle = 1.05 + inner * 0.35 - t * (1.1 - inner * 0.35); // Steep at the crown, level or drooping at the tip.
      return out.clone().multiplyScalar(Math.cos(angle * 0.9) * t * length).add(v(0, Math.sin(angle) * t * length + 0.01, 0));
    });
    shape.strip(k % 2 ? 'fern_a' : 'fern_b', path, side.add(v(0, (random() - 0.5) * 0.5, 0)).normalize(), length * 0.27, random(),
      (_, t) => [out.clone().multiplyScalar(0.35 + t * 0.3).add(UP).normalize(), t * t * 0.2, 0.3 + t * 0.75]);
  }
  return shape.build();
}

/** A mound of ling one unit across. */
export function heatherShape(seed: number): THREE.BufferGeometry {
  const random = rng(seed), shape = new Shape();
  for (let k = 0; k < 20; k++) {
    const a = k * 2.39996, away = Math.sqrt((k + 0.5) / 20) * 0.36, tilt = away * 1.7;
    const d = v(Math.cos(a) * tilt, 1, Math.sin(a) * tilt).normalize(), at = v(Math.cos(a) * away, 0, Math.sin(a) * away);
    const tall = 0.5 + random() * 0.2 - away * 0.25, turn = random() * Math.PI;
    shape.strip(random() < 0.55 ? 'heather_a' : 'heather_b', [at, at.clone().addScaledVector(d, tall)], v(Math.cos(turn), 0, Math.sin(turn)), tall * 0.62, random(),
      (p, t) => [v(p.x * 1.4, 0.8, p.z * 1.4).normalize(), t * 0.1, 0.25 + t * 0.85]);
  }
  return shape.build();
}

/** A few flowers on thin stalks, one unit tall. The shader picks which flower it is for each clump. */
export function flowerShape(seed: number): THREE.BufferGeometry {
  const random = rng(seed), shape = new Shape();
  for (let k = 0; k < 7; k++) {
    const a = k * 2.39996, away = 0.75 * Math.sqrt((k + 0.4) / 7), tall = 0.6 + random() * 0.4, tone = random();
    const foot = v(Math.cos(a) * away, -0.03, Math.sin(a) * away), tip = foot.clone().add(v((random() - 0.5) * 0.3, tall, (random() - 0.5) * 0.3));
    const [x, y] = SPRIG.clover, green = (p: V3, s: number, flex: number) => shape.corner(p, UP, x + 80 + s * 4, y + 90, [flex, 0.8, LEAF, tone]);
    const turn = random() * 3, across = v(Math.cos(turn) * 0.012, 0, Math.sin(turn) * 0.012);
    const [i, j, m, n] = [green(foot.clone().sub(across), 0, 0), green(foot.clone().add(across), 1, 0), green(tip.clone().sub(across), 0, 0.3), green(tip.clone().add(across), 1, 0.3)];
    shape.face(i, j, m, n);
    const facing = v((random() - 0.5) * 0.9, 1, (random() - 0.5) * 0.9).normalize(), side = facing.clone().cross(v(1, 0, 0)).normalize(), up = side.clone().cross(facing);
    const size = 0.17 + random() * 0.06;
    shape.strip('cream', [tip.clone().addScaledVector(up, -size / 2), tip.clone().addScaledVector(up, size / 2)], side, size, tone, () => [facing, 0.3, 1.1], HEAD);
  }
  return shape.build();
}

/** A lump one unit across, sunk into the ground: a stone, or a cushion of moss. */
export function lumpShape(seed: number): THREE.BufferGeometry {
  const random = rng(seed);
  const g = new THREE.IcosahedronGeometry(0.5, 2), p = g.getAttribute('position') as THREE.BufferAttribute, q = v(0, 0, 0);
  // A few flat cuts make a stone out of a ball.
  const cuts = Array.from({ length: 11 }, () => ({ n: v(random() - 0.5, random() * 0.9 - 0.25, random() - 0.5).normalize(), d: 0.33 + random() * 0.12 }));
  for (let i = 0; i < p.count; i++) {
    q.fromBufferAttribute(p, i);
    for (const { n, d } of cuts) q.addScaledVector(n, -Math.max(0, q.dot(n) - d));
    p.setXYZ(i, q.x, q.y * 0.72, q.z);
  }
  g.deleteAttribute('uv');
  // The icosahedron comes with separate corners per face. Averaging by place gives soft edges.
  const sum = new Map<string, V3>(), key = (i: number) => [p.getX(i), p.getY(i), p.getZ(i)].map((c) => c.toFixed(3)).join();
  g.computeVertexNormals();
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) (sum.get(key(i)) ?? sum.set(key(i), v(0, 0, 0)).get(key(i))!).add(q.fromBufferAttribute(n, i));
  for (let i = 0; i < p.count; i++) {
    q.copy(sum.get(key(i))!).normalize();
    n.setXYZ(i, q.x, q.y, q.z);
  }
  return g;
}
