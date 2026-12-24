import { readFileSync } from 'node:fs';
import { AnimationClip, BoxGeometry, Group, Matrix4, Object3D, PerspectiveCamera, Vector3, VectorKeyframeTrack } from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { swellHeight } from '../src/rendering/sea';
import { GroundPatch, onSite } from '../src/world/ground';
import { Instinct, wander, type Act } from '../src/world/instinct';
import { Creature, fishPose, FISH_SHOAL, LYNX_PACK, RAM_HERD, rayPose, RAY_SCHOOL } from '../src/world/wildlife';

/** The JSON part of a .glb. */
function read(name: string) {
  const file = readFileSync(new URL(`../assets/processed/${name}.glb`, import.meta.url));
  return JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString()) as {
    nodes: { name: string; mesh?: number }[];
    meshes: { primitives: { indices: number }[] }[];
    accessors: { count: number }[];
    animations?: { name: string }[];
  };
}
const triangles = (gltf: ReturnType<typeof read>, node: string) => {
  const mesh = gltf.nodes.find((n) => n.name === node)?.mesh;
  if (mesh === undefined) throw new Error(`${node} is missing`);
  return gltf.meshes[mesh]!.primitives.reduce((sum, p) => sum + gltf.accessors[p.indices]!.count / 3, 0);
};

describe('wildlife assets', () => {
  it.each([['glimmer_ray', 9500], ['silverfin', 2200], ['crag_lynx', 17000], ['crag_ram', 12000]])('%s has three levels within budget', (name, limit) => {
    const gltf = read(name);
    const counts = [0, 1, 2].map((l) => triangles(gltf, `${name}_LOD${l}`));
    expect(counts[0]).toBeLessThanOrEqual(limit);
    expect(counts[1]).toBeLessThan(counts[0]! * 0.5);
    expect(counts[2]).toBeLessThan(counts[1]! * 0.6);
  });
});

describe('rigged animals', () => {
  it.each([['crag_lynx', ['hit', 'idle', 'pounce', 'run', 'stalk']], ['crag_ram', ['idle', 'leap', 'walk']]])('%s has its clips', (name, clips) => {
    expect(read(name).animations!.map((a) => a.name)).toEqual(expect.arrayContaining(clips));
  });

  it('poses from time alone and switches level by distance', () => {
    const bone = new Object3D();
    bone.name = 'head';
    const scene = new Group().add(bone);
    for (const level of [0, 1, 2]) {
      const node = new Object3D();
      node.name = `crag_ram_LOD${level}`;
      scene.add(node);
    }
    const track = new VectorKeyframeTrack('head.position', [0, 1, 2], [0, 0, 0, 0, 5, 0, 0, 0, 0]);
    const ram = new Creature({ scene, animations: [new AnimationClip('walk', 2, [track]), new AnimationClip('leap', 2, [track])] } as unknown as GLTF, 'crag_ram');
    const height = () => ram.getObjectByName('head')!.position.y;
    ram.pose(['walk', 0.5, 1]);
    expect(height()).toBeCloseTo(2.5);
    ram.pose(['leap', 1, 1]);
    ram.pose(['walk', 4.5, 1]);
    expect(height()).toBeCloseTo(2.5);
    ram.pose(['walk', 1, 1], ['leap', 0, 1]);
    expect(height()).toBeCloseTo(2.5);

    const camera = new PerspectiveCamera();
    const shown = () => [0, 1, 2].filter((l) => ram.getObjectByName(`crag_ram_LOD${l}`)!.visible);
    camera.position.z = 20;
    ram.chooseLevel(camera);
    expect(shown()).toEqual([1]);
    camera.position.z = 90;
    ram.chooseLevel(camera);
    expect(shown()).toEqual([2]);
    camera.position.z = 2;
    ram.chooseLevel(camera, 1);
    expect(shown()).toEqual([1]);
  });
});

describe('ambient motion', () => {
  it('depends only on time', () => {
    for (const t of [0, 20, 30, 1234.5]) {
      expect(rayPose(3, t)).toEqual(rayPose(3, t));
      expect(fishPose(7, t)).toEqual(fishPose(7, t));
    }
  });
  it('keeps rays moving smoothly at a slow pace', () => {
    const at = (i: number, t: number) => new Vector3().setFromMatrixPosition(rayPose(i, t).matrix);
    for (let i = 0; i < RAY_SCHOOL.count; i++) {
      for (let t = 0; t < 400; t += 13) expect(at(i, t).distanceTo(at(i, t + 0.1))).toBeLessThan(1);
    }
  });
  it('shows some of the shoal at any time, and never high above the water', () => {
    for (let t = 0; t < 60; t += 1.7) {
      const seen = Array.from({ length: FISH_SHOAL.count }, (_, i) => fishPose(i, t)).filter((p) => p !== null);
      expect(seen.length).toBeGreaterThan(8);
      for (const { matrix: { elements: m } } of seen) {
        const above = m[13]! - swellHeight(m[12]!, m[14]!, t);
        expect(above).toBeLessThan(2.4);
        expect(above).toBeGreaterThan(-0.8);
      }
    }
  });
});

describe('ground', () => {
  it('reads the top surface inside the height window', () => {
    const patch = new GroundPatch([-5, -5], [5, 5]);
    patch.add(new BoxGeometry(8, 2, 8), new Matrix4().makeTranslation(0, 10, 0), 5, 20);
    patch.add(new BoxGeometry(8, 2, 8), new Matrix4().makeTranslation(0, 40, 0), 5, 20);
    expect(patch.height(0.3, 1.2)).toBeCloseTo(11);
    expect(patch.height(4.8, 0)).toBeNaN();
    expect(patch.height(90, 0)).toBeNaN();
  });
});

describe('finding ground', () => {
  const slab = (x: number, y: number, z: number, wide: number) => [new BoxGeometry(wide, 2, wide), new Matrix4().makeTranslation(x, y - 1, z)] as const;
  const paths = [[[-5, 0], [5, 0]], [[5, 0], [0, 4]]] as const;
  const patch = () => {
    const p = new GroundPatch([-60, -60], [60, 60]);
    p.add(...slab(-30, 20, 0, 6), 0, 40); // Too small
    p.add(...slab(25, 22, 0, 26), 0, 40);
    return p;
  };
  const wanted = new Vector3(-30, 20, 0);
  it('goes to the nearest ledge that holds the whole route', () => {
    const ground = patch();
    const site = ground.site(wanted, 58, paths, [])!;
    for (const [a, b] of paths) for (const p of [a, b]) expect(ground.height(...onSite(site, p))).toBeCloseTo(22);
  });
  it('keeps clear of what stands there, and gives up if nothing is left', () => {
    const site = patch().site(wanted, 58, paths, [{ centre: new Vector3(18, 22, 0), radius: 7 }])!;
    for (const path of paths) for (const p of path) {
      const [x, z] = onSite(site, p);
      expect(Math.hypot(x - 18, z)).toBeGreaterThan(6.9);
    }
    expect(patch().site(wanted, 58, paths, [{ centre: new Vector3(25, 22, 0), radius: 40 }])).toBeUndefined();
  });
});

describe.each([['lynx', LYNX_PACK.habits], ['ram', RAM_HERD.habits]])('instinct of the %s', (_, habits) => {
  const far = { x: 5000, y: 0, z: 5000 };
  const over = (act: Act) => ({ x: act.x + 6, y: 12, z: act.z + 2 });
  const gap = (a: Act, b: Act) => Math.hypot(a.x - b.x, a.z - b.z);

  it('wanders by the clock alone while no dragon is near', () => {
    const one = new Instinct(habits), two = new Instinct(habits);
    for (let t = 0; t < 40; t += 0.5) one.act(t, null);
    for (const t of [0, 40, 777]) {
      expect(two.act(t, far)).toEqual(wander(habits, t));
      if (t) expect(one.act(t, null)).toEqual(wander(habits, t));
    }
  });
  it('runs from a dragon, faces it from cover, then takes up its round again', () => {
    const animal = new Instinct(habits);
    let act = animal.act(100, null);
    const start = act;
    const dragon = over(act);
    const seen = new Set<string>();
    for (let t = 100; t < 125; t += 1 / 60) {
      const next = animal.act(t, dragon);
      expect(gap(act, next)).toBeLessThan(0.12); // Never jumps
      act = next;
      seen.add(act.mood);
    }
    expect([...seen]).toEqual(['flee', 'cover']);
    expect(Math.hypot(act.x - dragon.x, act.z - dragon.z)).toBeGreaterThan(6.4);
    expect(gap(act, start)).toBeGreaterThan(4);
    const towards = Math.atan2(dragon.x - act.x, dragon.z - act.z);
    expect(Math.cos(act.heading - towards)).toBeCloseTo(1, 3);
    for (let t = 125; t < 260; t += 1 / 60) {
      const next = animal.act(t, far);
      expect(gap(act, next)).toBeLessThan(0.12);
      act = next;
      seen.add(act.mood);
    }
    expect(seen).toContain('walk');
    expect(seen).toContain('rest');
  });
  it('stops to watch a dragon that keeps its distance', () => {
    const animal = new Instinct(habits);
    const { x, z } = animal.act(10, null);
    const dragon = { x: x + (habits.watchAt + habits.fleeAt) / 2, y: 0, z };
    for (let t = 10; t < 14; t += 0.1) animal.act(t, dragon);
    expect(animal.act(14, dragon)).toMatchObject({ mood: 'watch' });
  });
  it('gives the same single frame every time', () => {
    const dragon = over(wander(habits, 20));
    expect(new Instinct(habits).act(20, dragon)).toEqual(new Instinct(habits).act(20, dragon));
    expect(new Instinct(habits).act(20, dragon).mood).toBe('cover');
  });
});

describe('sky and sea prey', () => {
  it('rays part around the dragon', () => {
    const at = new Vector3().setFromMatrixPosition(rayPose(0, 30).matrix);
    const dragon = at.clone().add(new Vector3(8, 2, 0));
    const moved = new Vector3().setFromMatrixPosition(rayPose(0, 30, dragon).matrix);
    expect(moved.distanceTo(dragon)).toBeGreaterThan(at.distanceTo(dragon) + 20);
    expect(rayPose(0, 30, dragon.setY(5000)).matrix).toEqual(rayPose(0, 30).matrix);
  });
  it('more fish leap when the dragon skims over the shoal', () => {
    const seen = (dragon: Vector3 | null) => {
      let n = 0;
      for (let t = 0; t < 30; t += 1.3) for (let i = 0; i < FISH_SHOAL.count; i++) n += +(fishPose(i, t, dragon && dragon.set(fishTrack(t).x, 5, fishTrack(t).z)) !== null);
      return n;
    };
    const fishTrack = (t: number) => {
      const found = Array.from({ length: FISH_SHOAL.count }, (_, i) => fishPose(i, t)).filter((p) => p !== null);
      return found.reduce((sum, p) => sum.add(new Vector3().setFromMatrixPosition(p.matrix)), new Vector3()).divideScalar(found.length);
    };
    expect(seen(new Vector3())).toBeGreaterThan(seen(null) * 1.5);
  });
});
