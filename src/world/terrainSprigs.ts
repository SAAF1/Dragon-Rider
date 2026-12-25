import * as THREE from 'three/webgpu';
import { rng } from './noise';

/** Where each picture lies in terrain_sprigs, in pixels of 2048: x, y, width, height. Matches SPRIGS in sprigs.py. */
export const SPRIG = {
  spray_a: [0, 0, 512, 512], spray_b: [512, 0, 512, 512], shrub_a: [0, 512, 512, 512], shrub_b: [512, 512, 512, 512],
  fern_a: [1024, 0, 256, 1024], fern_b: [1280, 0, 256, 1024], bark: [1536, 0, 512, 1024],
  heather_a: [0, 1024, 256, 512], heather_b: [256, 1024, 256, 512],
  cream: [512, 1024, 256, 256], pink: [768, 1024, 256, 256], daisy: [1024, 1024, 256, 256], clover: [1280, 1024, 256, 256],
  oak: [512, 1280, 256, 256], pine: [768, 1280, 256, 256], birch_tree: [1024, 1280, 256, 256], snag: [1280, 1280, 256, 256],
  needles: [1536, 1024, 512, 512], birch: [0, 1536, 512, 512], twigs: [512, 1536, 512, 512], litter: [1024, 1536, 512, 512], pale: [1536, 1536, 512, 512],
} as const;
type Sprig = keyof typeof SPRIG;
const SHEET = 2048;

/** What a corner of a plant is made of. */
export const LEAF = 0, WOOD = 1, HEAD = 2;

type V3 = THREE.Vector3;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const UP = v(0, 1, 0);

/** Collects cards and branches into one mesh. nature: how freely it moves, how much light it gets, what it is, and its tone. */
class Shape {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly map: number[] = [];
  private readonly nature: number[] = [];
  private readonly index: number[] = [];

  corner(p: V3, n: V3, u: number, w: number, nature: readonly [number, number, number, number]): number {
    this.position.push(p.x, p.y, p.z);
    this.normal.push(n.x, n.y, n.z);
    this.map.push(u / SHEET, w / SHEET);
    this.nature.push(...nature);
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

  triangle(a: number, b: number, c: number): void {
    this.index.push(a, b, c);
  }

  /** A quad from four corners: two at the foot, two at the top. */
  face(a: number, b: number, c: number, d: number): void {
    this.index.push(a, b, c, c, b, d);
  }

  /**
   * A branch through points, with its own radius at each. ribs makes the foot of a trunk run out into roots: how far the
   * outline swells and sinks at a point, as a share of the radius.
   */
  branch(bark: 'bark' | 'pale', path: V3[], radii: number[], sides: number, random: () => number, light: (p: V3) => number, ribs?: (i: number, angle: number) => number, /** How far the wind moves it. */ bend = (p: V3) => p.y * p.y * 0.12): void {
    const [x, y, w, h] = SPRIG[bark];
    const shift = random() * Math.PI * 2, off = random() * 0.4;
    let last = -1, a = new THREE.Vector3();
    path.forEach((p, i) => {
      const along = path[Math.min(i + 1, path.length - 1)]!.clone().sub(path[Math.max(i - 1, 0)]!).normalize();
      // Carry the ring on from the one before, or it would twist where the branch turns.
      if (!i) a = along.clone().cross(Math.abs(along.y) > 0.9 ? v(1, 0, 0) : UP);
      a.addScaledVector(along, -a.dot(along)).normalize();
      const b = along.clone().cross(a), ring = this.position.length / 3;
      // The scars of birch bark lie across it, so its picture runs up and down again from ring to ring, or they would be drawn out into stripes.
      const up = bark === 'pale' ? (i % 2 ? 0.05 : 0.95) : 1 - (off + (i / (path.length - 1)) * 0.6);
      for (let k = 0; k <= sides; k++) {
        const angle = (k / sides) * Math.PI * 2 + shift;
        const n = a.clone().multiplyScalar(Math.cos(angle)).addScaledVector(b, Math.sin(angle));
        const swell = ribs?.(i, (k % sides) / sides * Math.PI * 2) ?? 0;
        // The bark's picture repeats sideways, so once round meets itself.
        this.corner(p.clone().addScaledVector(n, radii[i]! * (1 + swell)), n, x + 3 + (k / sides) * (w - 6), y + 4 + up * (h - 8),
          [bend(p), light(p) * (1 + Math.min(swell, 0) * 1.6), WOOD, 0.5]);
        if (last >= 0 && k) this.index.push(last + k - 1, last + k, ring + k - 1, ring + k - 1, last + k, ring + k);
      }
      last = ring;
    });
  }

  /** upTo: make it this tall. */
  build(upTo?: number): THREE.BufferGeometry {
    if (upTo) {
      const scale = upTo / this.position.reduce((most, c, i) => (i % 3 === 1 ? Math.max(most, c) : most), 0);
      this.position.forEach((c, i) => (this.position[i] = c * scale));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.map, 2));
    g.setAttribute('nature', new THREE.Float32BufferAttribute(this.nature, 4));
    g.setIndex(this.index);
    return g;
  }
}

/** Between two directions, as a unit vector. */
const between = (a: V3, b: V3, t: number): V3 => a.clone().lerp(b, t).normalize();

/** A leafy card growing from a point, turned at random about its own length. */
function hang(shape: Shape, sprig: Sprig, at: V3, direction: V3, size: number, random: () => number, lit: (p: V3, t: number) => [V3, number, number]): void {
  const side = direction.clone().cross(v(random() - 0.5, random() - 0.5, random() - 0.5)).normalize();
  shape.strip(sprig, [at.clone().addScaledVector(direction, -size * 0.12), at.clone().addScaledVector(direction, size * 0.88)], side, size, random(), lit);
}

/** How one kind of tree grows. Lengths are shares of its height. */
interface Habit {
  bark: 'bark' | 'pale';
  /** Radius at breast height, and how far the trunk leans towards +x, where the wind blows. */
  girth: number;
  lean: number;
  /** Length of the trunk before it divides, and of each round of branches after that. */
  reach: number[];
  /** How many branches leave at each fork, besides the one that carries on. */
  forks: number[];
  /** Spread between a branch and the one it leaves, in radians. */
  spread: number;
  /** How much each round turns up to the light, and gives way to the wind. */
  rise: number;
  wind: number;
  /** Crookedness. */
  kink: number;
  /** Side branches leave the leader all the way up, as on a birch or pine. */
  leader: boolean;
  /** What hangs at the ends: pictures, how many to a cluster, how large, and how flat the cluster is. */
  leaves?: { sprigs: Sprig[]; count: number; size: number; flat: number; droop: number };
  /** Share of branches that broke off. */
  dead: number;
}
export const HABITS = {
  /** Broad and heavy, dividing low, with a layered crown: the trees on the arches of plate 09. */
  oak: {
    bark: 'bark', girth: 0.036, lean: 0.12, reach: [0.2, 0.25, 0.19, 0.14, 0.09], forks: [3, 2, 1, 1], spread: 0.8, rise: 0.14, wind: 0.08, kink: 0.24, leader: false,
    leaves: { sprigs: ['spray_a', 'spray_b'], count: 7, size: 0.15, flat: 0.75, droop: 0 }, dead: 0.09,
  },
  /** Bent over by the sea wind, its needles in flat pads on the lee side. */
  pine: {
    bark: 'bark', girth: 0.024, lean: 0.42, reach: [0.86, 0.26, 0.12, 0.07], forks: [11, 1, 1], spread: 1.15, rise: 0.12, wind: 0.34, kink: 0.13, leader: true,
    leaves: { sprigs: ['needles'], count: 4, size: 0.13, flat: 0.35, droop: 0 }, dead: 0.14,
  },
  /** Slim and pale, with thin branches that hang at the ends and light between them. */
  birch: {
    bark: 'pale', girth: 0.0155, lean: 0.12, reach: [0.88, 0.25, 0.13], forks: [13, 2], spread: 0.75, rise: 0.12, wind: 0.12, kink: 0.09, leader: true,
    leaves: { sprigs: ['birch', 'spray_b'], count: 6, size: 0.13, flat: 1, droop: 0.4 }, dead: 0.05,
  },
  /** Dead for years: broken limbs and a few bare twigs. */
  snag: {
    bark: 'bark', girth: 0.03, lean: 0.2, reach: [0.42, 0.26, 0.15, 0.09], forks: [3, 1, 2], spread: 0.85, rise: 0.2, wind: 0.14, kink: 0.32, leader: false,
    leaves: { sprigs: ['twigs'], count: 1, size: 0.17, flat: 1, droop: 0 }, dead: 0.3,
  },
} satisfies Record<string, Habit>;
export type TreeKind = keyof typeof HABITS;
export const TREE_KINDS: readonly TreeKind[] = ['oak', 'pine', 'birch', 'snag'];
export const TREE_SEED: Record<TreeKind, number> = { oak: 31, pine: 41, birch: 51, snag: 61 };
/** How much of the world a tree's photograph shows, for a tree one unit tall. */
export const TREE_CARD = { wide: 1.44, tall: 1.04 } as const;
/** The photograph of a tree in terrain_sprigs: x, y, width, height as shares. Taken by pipeline/capture/treeCards.mjs. */
export function treePicture(kind: TreeKind): [number, number, number, number] {
  return SPRIG[kind === 'birch' ? 'birch_tree' : kind].map((n) => n / SHEET) as [number, number, number, number];
}

/**
 * A tree about one unit tall. Branches leave along the wood they grow from and bend away from it, thinning at every fork so
 * that the cross-sections add up, and leaves gather in clusters at the ends with sky between them. The simple version has
 * the same bones without the thin ones, and fewer, larger sprays in the same clusters.
 */
export function treeShape(kind: TreeKind, seed: number, simple: boolean): THREE.BufferGeometry {
  const habit: Habit = HABITS[kind], random = rng(seed), shape = new Shape();
  const wobble = () => random() - 0.5;
  const ends: { at: V3; along: V3 }[] = [];
  const bones: { path: V3[]; radii: number[]; depth: number }[] = [];
  const DOWNWIND = v(1, 0, 0);

  const grow = (from: V3, start: V3, aim: V3, radius: number, depth: number, length: number, collar: number): void => {
    const trunk = depth === 0, last = depth >= habit.reach.length - 1;
    const steps = trunk ? (habit.leader ? 9 : 5) : last ? 2 : depth === 1 ? 5 : 3;
    const broken = !trunk && random() < habit.dead * (depth === 1 ? 0.35 : 1);
    if (broken) length *= 0.25 + random() * 0.3;
    const d = start.clone(), p = from.clone(), path = [p.clone()], ways = [d.clone()], radii = [radius * (1 + collar)];
    // Wood thins a little along the way, and a leader loses what its side branches take.
    const end = trunk && habit.leader ? 0.16 : broken ? 0.8 : 0.74;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      // It leaves the way its parent was going, and has bent to its own course after the first third.
      d.lerp(aim, Math.min(0.62, 0.4 + t * 0.3)).add(v(wobble(), wobble() * 0.6, wobble()).multiplyScalar(habit.kink * (trunk ? 0.8 : 1.5)));
      d.add(UP.clone().multiplyScalar(habit.rise * (trunk ? 0.3 : 0.35))).addScaledVector(DOWNWIND, habit.wind * (trunk ? 0.25 * t : 0.4));
      d.normalize();
      p.addScaledVector(d, length / steps);
      path.push(p.clone());
      ways.push(d.clone());
      radii.push(radius * (1 + (end - 1) * t) * (1 + collar * Math.max(0, 1 - t * steps * 0.6)));
    }
    bones.push({ path, radii, depth });
    if (broken) return;
    if (last) {
      ends.push({ at: p, along: d });
      return;
    }
    const count = habit.forks[depth]!, turn = random() * Math.PI * 2, next = habit.reach[depth + 1]!;
    if (trunk && habit.leader) {
      for (let k = 0; k < count; k++) {
        const t = 0.3 + 0.68 * ((k + random() * 0.7) / count), i = Math.min(steps - 1, Math.floor(t * steps)), f = t * steps - i;
        const at = path[i]!.clone().lerp(path[i + 1]!, f), way = ways[i + 1]!, own = radii[i]! * (1 - f) + radii[i + 1]! * f;
        const a = turn + k * 2.39996 + wobble() * 0.5, out = v(Math.cos(a), 0.1, Math.sin(a));
        const aimed = between(way, out, 0.5 + habit.spread * 0.35).addScaledVector(DOWNWIND, habit.wind).normalize();
        // Longest a third of the way up, short at the top.
        grow(at, between(way, out, 0.35), aimed, Math.max(own * 0.5, 0.0035), 1, next * (0.45 + 0.75 * Math.sin(Math.min(1, (1.08 - t) * 1.6) * 1.57)) * (0.8 + random() * 0.4), 0.45);
      }
      ends.push({ at: p, along: d });
      return;
    }
    // One carries on and the rest leave it. Together they are as thick as what they came from.
    const main = 0.52 + random() * 0.16, tip = radius * end;
    const side = d.clone().cross(Math.abs(d.y) > 0.95 ? v(1, 0, 0) : UP).normalize(), up = side.clone().cross(d);
    for (let k = 0; k <= count; k++) {
      const a = turn + (k / (count + 1)) * Math.PI * 2 + wobble() * 0.6;
      const away = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
      const angle = habit.spread * (k ? 0.9 + random() * 0.5 : 0.35 + random() * 0.35) * (depth === 0 ? 1.15 : 1);
      const aimed = d.clone().multiplyScalar(Math.cos(angle)).addScaledVector(away, Math.sin(angle)).normalize();
      const share = k ? (1 - main) / count : main;
      grow(p.clone().addScaledVector(d, -tip * 0.6), d, aimed, tip * share ** (1 / 2.3), depth + 1, next * (k ? 0.75 + random() * 0.45 : 0.95 + random() * 0.25), k ? 0.12 : share ** (-1 / 2.3) - 1);
    }
  };
  const lean = v(habit.lean, 1, wobble() * 0.25).normalize();
  grow(v(0, 0, 0), between(UP, lean, 0.3), lean, habit.girth, 0, habit.reach[0]!, 0);

  // Where the leaves are, so that wood and leaves know how deep in the shade they lie.
  const crown = ends.reduce((sum, e) => sum.add(e.at), v(0, 0, 0)).divideScalar(Math.max(1, ends.length));
  const size = v(0.02, 0.02, 0.02);
  for (const { at } of ends) size.max(v(Math.abs(at.x - crown.x), Math.abs(at.y - crown.y), Math.abs(at.z - crown.z)));
  const bark = (p: V3) => THREE.MathUtils.clamp(1.02 - p.y * 0.75, 0.42, 1);

  const roots = Array.from({ length: 5 }, (_, k) => ({ at: (k + wobble() * 0.6) * 1.2566, far: 0.6 + random() * 0.8 }));
  for (const { path, radii, depth } of bones) {
    if (simple && depth > (habit.leader ? 1 : 2)) continue;
    if (depth === 0) {
      // The foot: it widens into the ground, and runs out into roots.
      const foot = [-0.03, -0.004, 0.012, 0.035].map((y) => v(path[1]!.x * Math.max(y, 0) * 2, y, path[1]!.z * Math.max(y, 0) * 2)), flare = [2.6, 1.85, 1.4, 1.12];
      const whole = simple ? [foot[0]!, foot[2]!, ...path.slice(1)] : [...foot, ...path.slice(1)];
      const thick = simple ? [2.4, 1.4].map((f) => f * habit.girth).concat(radii.slice(1)) : flare.map((f) => f * habit.girth).concat(radii.slice(1));
      const phase = random() * 6;
      shape.branch(habit.bark, whole, thick, simple ? 5 : 11, random, (p) => bark(p) * THREE.MathUtils.clamp(0.55 + p.y * 9, 0.4, 1), simple ? undefined : (i, angle) => {
        const root = Math.max(...roots.map((r) => r.far * Math.exp(-5 * (((angle - r.at + Math.PI * 3) % (Math.PI * 2)) - Math.PI) ** 2)));
        const low = [0.75, 0.5, 0.26, 0.1][i] ?? 0;
        return (root - 0.45) * low + Math.sin(angle * 2 + phase + i * 0.7) * 0.07 + Math.sin(angle * 3 - phase + i * 1.3) * 0.045;
      });
    } else {
      const keep = simple ? path.map((_, i) => i).filter((i) => i % 2 === 0 || i === path.length - 1) : path.map((_, i) => i);
      shape.branch(habit.bark, keep.map((i) => path[i]!), keep.map((i) => radii[i]!), simple ? 3 : depth === 1 ? 7 : depth === 2 ? 5 : 3, random, bark);
    }
  }

  const { leaves } = habit;
  if (!leaves) return shape.build(1);
  for (const [n, { at, along }] of ends.entries()) {
    // Clusters differ in size, and a few ends are bare.
    if (kind !== 'snag' && random() < 0.05) continue;
    const swell = 0.7 + random() * 0.6, count = simple ? (leaves.count > 1 ? (n % 3 ? 2 : 3) : 1) : Math.round(leaves.count * swell);
    const wide = leaves.size * swell * 0.62, middle = at.clone().addScaledVector(along, wide * 0.45);
    // The top and the outside of each cluster catch the light, and so do the top and the outside of the crown.
    const outside = middle.clone().sub(crown).divide(size), sky = THREE.MathUtils.clamp(0.42 + outside.y * 0.42 + Math.hypot(outside.x, outside.z) * 0.24, 0.16, 1);
    const lit = (p: V3, t: number): [V3, number, number] => {
      const q = p.clone().sub(middle).divideScalar(wide * 1.7);
      const n = q.clone().multiplyScalar(0.9).add(outside.clone().multiplyScalar(0.35)).add(v(0, 0.35, 0)).normalize();
      return [n, 0.05 + p.y * p.y * 0.12 + t * 0.08, THREE.MathUtils.clamp((0.5 + q.y * 0.62 + (q.length() - 0.5) * 0.25) * (0.5 + sky * 0.75), 0.14, 1.12)];
    };
    for (let c = 0; c < count; c++) {
      const a = c * 2.39996 + n, h = simple ? 0.35 : 1 - (1.7 * (c + 0.5)) / count, level = Math.sqrt(Math.max(0, 1 - h * h));
      const out = v(Math.cos(a) * level, h * leaves.flat - leaves.droop, Math.sin(a) * level).addScaledVector(along, 0.75).normalize();
      const long = leaves.size * (0.75 + random() * 0.5) * (simple ? 1.5 : 1) * (0.6 + swell * 0.4);
      hang(shape, leaves.sprigs[Math.floor(random() * leaves.sprigs.length)]!, at.clone().addScaledVector(along, -wide * 0.25 * random()), out, long, random, lit);
    }
  }
  return shape.build(1);
}

/** A bush about one unit tall, of several clumps of different height with gaps between them. */
export function shrubShape(seed: number, upright: boolean): THREE.BufferGeometry {
  const random = rng(seed), shape = new Shape();
  const clumps = Array.from({ length: 5 }, (_, k) => {
    const a = k * 2.39996 + random(), away = k ? (upright ? 0.2 : 0.36) * (0.7 + random() * 0.6) : 0;
    return { x: Math.cos(a) * away, z: Math.sin(a) * away, tall: (upright ? 0.95 : 0.62) * (k ? 0.5 + random() * 0.5 : 1), wide: (upright ? 0.24 : 0.3) * (0.8 + random() * 0.4) };
  });
  for (const { x, z, tall, wide } of clumps) {
    const foot = v(x * 0.45, 0, z * 0.45), top = v(x * 1.15, tall * 0.72, z * 1.15), axis = top.clone().sub(foot);
    const lit = (p: V3, t: number): [V3, number, number] => {
      const up = THREE.MathUtils.clamp(p.y / tall, 0, 1.1), q = p.clone().sub(foot.clone().addScaledVector(axis, up * 0.8)).divideScalar(wide);
      return [v(q.x + x, 0.4 + up * 0.5, q.z + z).normalize(), p.y * 0.14 + t * 0.05, THREE.MathUtils.clamp(0.1 + up * 0.62 + Math.hypot(q.x, q.z) * 0.16, 0.1, 1.05)];
    };
    // Sprays climb the stem, spreading below and gathering to a tip.
    for (let c = 0; c < 9; c++) {
      const h = ((c + random() * 0.6) / 9) ** 1.2, a = c * 2.39996 + random();
      const out = v(Math.cos(a), 0.25 + h * 1.5, Math.sin(a)).normalize();
      hang(shape, upright ? (c % 3 ? 'birch' : 'shrub_a') : c % 2 ? 'shrub_a' : 'shrub_b', foot.clone().addScaledVector(axis, 0.02 + h * 0.88), out, wide * (1.5 - h * 0.45) * (0.8 + random() * 0.45), random, lit);
    }
    shape.branch('bark', [foot, foot.clone().addScaledVector(axis, 0.5), top], [0.011, 0.008, 0.003], 3, random, () => 0.3);
  }
  return shape.build(1);
}

/** Creepers hanging one unit down from a ledge: a few strands of different length, leafy all the way, swinging clear of each other. */
export function vineShape(seed: number): THREE.BufferGeometry {
  const random = rng(seed), shape = new Shape();
  for (let k = 0; k < 5; k++) {
    const x = (k - 2) * 0.05 + (random() - 0.5) * 0.04, long = k === 2 ? 1 : 0.35 + random() * 0.6, phase = random() * 6;
    const path = Array.from({ length: 6 }, (_, i) => {
      const t = i / 5;
      return v(x + Math.sin(t * 5 + phase) * 0.012, 1 - t * long, Math.sin(t * 3.4 + phase * 2) * 0.012 + 0.01 * Math.sin(t * Math.PI));
    });
    const lit = (p: V3, t: number): [V3, number, number] => [v(p.x * 3, 0.45, 0.8).normalize(), (1 - p.y) * 0.05 + t * 0.004, 0.45 + 0.5 * random()];
    // The stem comes out of a crack in the face behind it and is round, so that no side of it is too thin to see and its leaves never seem to float
    const thick = 0.0034 + random() * 0.001;
    shape.branch('bark', [v(x * 0.7, 0.985, -0.13), v(x * 0.9, 1.004, -0.03), ...path], [1.5, 1.3, 1.1, 1, 0.9, 0.75, 0.6, 0.35].map((r) => thick * r), 3, random, (p) => 0.45 + 0.1 * p.y, undefined, (p) => Math.max(1 - p.y, 0) * 0.05);
    const count = Math.round(56 * long);
    for (let c = 0; c < count; c++) {
      const t = (c + random() * 0.7) / count, i = Math.min(4, Math.floor(t * 5)), at = path[i]!.clone().lerp(path[i + 1]!, t * 5 - i);
      const a = c * 2.39996 + phase, out = v(Math.cos(a) * 0.75, -0.75 - random() * 0.6, Math.abs(Math.sin(a)) * 0.75).normalize();
      hang(shape, c % 2 ? 'birch' : 'shrub_b', at, out, (0.064 - t * 0.026) * (0.75 + random() * 0.5), random, lit);
    }
  }
  return shape.build();
}

/** Bare roots that have grown out over an edge, one unit down at the longest. */
export function rootShape(seed: number): THREE.BufferGeometry {
  const random = rng(seed), shape = new Shape();
  for (let k = 0; k < 6; k++) {
    const long = k ? 0.35 + random() * 0.55 : 1, x = (k - 2.5) * 0.09 + (random() - 0.5) * 0.06, side = (random() - 0.5) * 0.5;
    const path = [v(x * 0.7, 1.02, -0.25), v(x * 0.9, 1.01, -0.05), ...[0.2, 0.5, 0.8, 1].map((t) => v(x + side * t * long * 0.5 + (random() - 0.5) * 0.05, 1 - t * long, 0.05 + (random() - 0.4) * 0.09))];
    const thick = 0.014 + random() * 0.012;
    shape.branch('bark', path, path.map((_, i) => thick * (1 - (i / path.length) * 0.85)), 4, random, (p) => 0.35 + p.y * 0.4);
  }
  return shape.build();
}

/** What a dragon left at its nest: four long scratches side by side, and bits of old shell. One unit across, lying flat. */
export function relicShape(seed: number): THREE.BufferGeometry {
  const random = rng(seed), shape = new Shape();
  for (let k = 0; k < 4; k++) {
    const x = -0.3 + k * 0.1, long = 0.62 + (k === 1 || k === 2 ? 0.2 : 0) + random() * 0.08;
    const path = [0, 0.25, 0.5, 0.75, 1].map((t) => v(x + Math.sin(t * 1.6) * 0.09, 0, -0.42 + t * long));
    // Deepest in the middle, running out to nothing: a dark groove with a pale scraped lip
    shape.branch('bark', path, [0.001, 0.013, 0.016, 0.011, 0.001], 4, random, () => 0.12);
    shape.branch('pale', path.map((p) => p.clone().add(v(0.021, -0.004, 0))), [0.001, 0.009, 0.01, 0.007, 0.001], 4, random, () => 0.7);
  }
  for (let k = 0; k < 6; k++) {
    const at = v(0.2 + random() * 0.28, 0, (random() - 0.5) * 0.8), size = 0.035 + random() * 0.05, turn = random() * 6.28, up = v((random() - 0.5) * 0.8, 1, (random() - 0.5) * 0.8).normalize();
    const [x, y] = SPRIG.pale, middle = shape.corner(at.clone().add(v(0, size * 0.55, 0)), up, x + 200, y + 200, [0, 0.95, WOOD, 0.5]);
    const rim = Array.from({ length: 5 }, (_, i) => {
      const a = turn + i * 0.95, r = size * (0.7 + random() * 0.5);
      return shape.corner(at.clone().add(v(Math.cos(a) * r, size * (random() * 0.2), Math.sin(a) * r)), up, x + 200 + Math.cos(a) * 60, y + 200 + Math.sin(a) * 60, [0, 0.5, WOOD, 0.5]);
    });
    for (let i = 0; i < 4; i++) shape.triangle(middle, rim[i]!, rim[i + 1]!);
  }
  return shape.build();
}

/** A flat patch of fallen leaves, one unit across. */
export function litterShape(): THREE.BufferGeometry {
  const shape = new Shape();
  shape.strip('litter', [v(0, 0, -0.5), v(0, 0, 0.5)], v(1, 0, 0), 1, 0.5, () => [UP, 0, 0.75]);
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
