import { existsSync, statSync } from 'node:fs';
import { NodeIO, type Document, type Node } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { AnimationClip, Group, Matrix4, Object3D, PerspectiveCamera, Quaternion, Vector3, VectorKeyframeTrack } from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { SHAPES_USED } from '../src/characters/face';
import { Figure, type ClipFacts } from '../src/characters/figure';

/** megabytes: textures that stay compressed on the GPU take a quarter of the memory there, and two or three times as much on disk. */
interface Cast { triangles: number[]; megabytes: number; clips: string[]; sockets: string[]; feet: string[]; moving: string[]; grounded: string[]; tall: [string, number, number] }
/** What the game relies on. The first level of people is above the usual budget on purpose: a face that moves is seen from 1.5 m. */
const CAST: Record<string, Cast> = {
  kael: {
    triangles: [62_000, 16_000, 1300], megabytes: 15.5,
    clips: ['idle', 'walk', 'run', 'jump', 'fall', 'land', 'glide', 'torch_idle', 'torch_swing_left', 'torch_swing_right', 'stagger', 'reach', 'kneel', 'kneel_offer', 'kneel_throw', 'talk', 'nod', 'offer', 'throw', 'pick_up', 'put_down', 'touch', 'hook_throw', 'ride', 'ride_lean_left', 'ride_lean_right', 'ride_crouch'],
    sockets: ['hand_R', 'hand_L', 'back', 'belt'], feet: ['toe_L', 'toe_R'], moving: ['walk', 'run'],
    grounded: ['idle', 'walk', 'torch_idle', 'torch_swing_left', 'torch_swing_right', 'stagger', 'reach', 'kneel', 'kneel_offer', 'kneel_throw', 'talk', 'nod', 'offer', 'throw', 'pick_up', 'put_down', 'touch', 'hook_throw'], tall: ['head', 1.45, 1.55],
  },
  crag_lynx: {
    triangles: [12_000, 4100, 1000], megabytes: 6,
    clips: ['idle', 'prowl', 'run', 'crouch', 'lunge', 'hit', 'flee', 'snarl'],
    sockets: ['mouth'], feet: ['paw.L', 'paw.R', 'toes.L', 'toes.R'], moving: ['prowl', 'run', 'flee'], grounded: ['idle', 'prowl', 'crouch', 'snarl'], tall: ['scapula.L', 0.95, 1.1],
  },
  crag_ram: {
    triangles: [12_000, 5500, 1000], megabytes: 6, clips: ['idle', 'graze', 'walk'],
    sockets: ['mouth'], feet: ['paw.L', 'paw.R', 'toes.L', 'toes.R'], moving: ['walk'], grounded: ['idle', 'graze', 'walk'], tall: ['scapula.L', 0.8, 1],
  },
};

const VILLAGER = {
  triangles: [30_000, 11_000, 1100], megabytes: 9, clips: ['idle', 'walk', 'run', 'talk', 'listen', 'wave', 'cheer', 'cower', 'haul', 'hammer'],
  sockets: ['hand_R', 'hand_L'], feet: ['toe_L', 'toe_R'], moving: ['walk', 'run'], grounded: ['idle', 'walk', 'talk', 'listen', 'wave', 'cower', 'haul', 'hammer'],
};
CAST.villager_a = { ...VILLAGER, tall: ['head', 1.55, 1.68] };
CAST.villager_b = { ...VILLAGER, tall: ['head', 1.42, 1.55] };
/** Seen up close in the story, so their first level is richer. Astrid's counts her separate head, brows and lashes. */
const RIDER = { ...VILLAGER, clips: ['idle', 'walk', 'run', 'talk', 'listen', 'wave', 'stagger', 'ride', 'ride_lean_left', 'ride_lean_right', 'ride_crouch', 'nod', 'offer'], grounded: ['idle', 'walk', 'talk', 'listen', 'wave', 'stagger', 'nod', 'offer'] };
CAST.astrid = { ...RIDER, triangles: [62_000, 15_500, 1200], megabytes: 16, tall: ['head', 1.47, 1.58] };
CAST.soren = { ...RIDER, triangles: [42_000, 14_000, 1200], tall: ['head', 1.55, 1.68] };
CAST.halvard = { ...VILLAGER, triangles: [45_000, 15_500, 1200], megabytes: 10, clips: ['idle', 'walk', 'run', 'talk', 'listen', 'wave', 'cower', 'horn'], grounded: ['idle', 'walk', 'talk', 'listen', 'wave', 'cower', 'horn'], tall: ['head', 1.57, 1.7] };

/** In the background only, under goggles, so their faces never move. */
const CADET = { ...RIDER, triangles: [10_100, 4300, 1200], megabytes: 4, clips: [...RIDER.clips, 'cheer'] };
CAST.villager_c = { ...VILLAGER, triangles: [10_100, 4600, 1650], megabytes: 5, tall: ['head', 1.42, 1.55] };
CAST.villager_d = { ...VILLAGER, triangles: [10_100, 4600, 1250], megabytes: 5, tall: ['head', 1.55, 1.68] };
CAST.cadet_a = { ...CADET, tall: ['head', 1.55, 1.68] };
CAST.cadet_b = { ...CADET, tall: ['head', 1.47, 1.58] };

/** Plays a clip of a file without a renderer. */
class Puppet {
  private readonly tracks = new Map<string, Map<Node, { path: string; times: Float32Array; read: (i: number) => number[] }[]>>();
  constructor(doc: Document) {
    for (const clip of doc.getRoot().listAnimations()) {
      const nodes = new Map<Node, { path: string; times: Float32Array; read: (i: number) => number[] }[]>();
      for (const channel of clip.listChannels()) {
        const [node, sampler] = [channel.getTargetNode()!, channel.getSampler()!];
        const values = sampler.getOutput()!;
        const list = nodes.get(node) ?? [];
        list.push({ path: channel.getTargetPath()!, times: sampler.getInput()!.getArray() as Float32Array, read: (i) => values.getElement(i, []) });
        nodes.set(node, list);
      }
      this.tracks.set(clip.getName(), nodes);
    }
  }
  /** Where a node is at a moment of a clip. */
  at(clip: string, time: number, node: Node): Vector3 {
    const world = new Matrix4();
    for (let n: Node | null = node; n; n = n.getParentNode()) {
      const place = { translation: n.getTranslation() as number[], rotation: n.getRotation() as number[], scale: n.getScale() as number[] };
      for (const { path, times, read } of this.tracks.get(clip)!.get(n) ?? []) {
        let i = 0;
        while (i < times.length - 2 && times[i + 1]! <= time) i++;
        const span = (times[i + 1] ?? times[i]!) - times[i]!;
        const share = span ? Math.min(Math.max((time - times[i]!) / span, 0), 1) : 0;
        const [a, b] = [read(i), read(Math.min(i + 1, times.length - 1))];
        if (path === 'rotation') place.rotation = new Quaternion(...(a as [number, number, number, number])).slerp(new Quaternion(...(b as [number, number, number, number])), share).toArray();
        else place[path as 'translation' | 'scale'] = a.map((x, k) => x + (b[k]! - x) * share);
      }
      const own = new Matrix4().compose(new Vector3(...(place.translation as [number, number, number])), new Quaternion(...(place.rotation as [number, number, number, number])), new Vector3(...(place.scale as [number, number, number])));
      world.premultiply(own);
    }
    return new Vector3().setFromMatrixPosition(world);
  }
}

describe.each(Object.entries(CAST))('%s', (name, cast) => {
  const path = `assets/processed/${name}.glb`;
  let doc: Document, puppet: Puppet, facts: Record<string, ClipFacts>;
  const node = (wanted: string) => doc.getRoot().listNodes().find((n) => n.getName() === wanted)!;
  /** A level is one mesh, whatever its materials, and for people the face that moves. */
  const parts = (level: number) => [`${name}_LOD${level}`, `${name}_FACE${level}`].flatMap((n) => node(n)?.getMesh()?.listPrimitives() ?? []);

  beforeAll(async () => {
    await MeshoptDecoder.ready;
    doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read(path);
    puppet = new Puppet(doc);
    facts = JSON.parse(node(`${name}_rig`).getExtras().clips as string) as Record<string, ClipFacts>;
  });

  it('is there, and small enough for Git and the network', () => {
    expect(existsSync(path)).toBe(true);
    expect(statSync(path).size / 1048576).toBeLessThan(cast.megabytes);
  });
  it('keeps to its triangle budget at each level', () => {
    cast.triangles.forEach((limit, level) => expect(parts(level).reduce((sum, p) => sum + p.getIndices()!.getCount() / 3, 0), `level ${level}`).toBeLessThanOrEqual(limit));
  });
  it('has every clip, with its facts', () => {
    const names = doc.getRoot().listAnimations().map((a) => a.getName());
    expect(cast.clips.filter((c) => !names.includes(c) || !(facts[c]!.seconds > 0))).toEqual([]);
    for (const clip of cast.moving) expect(facts[clip]!.speed, clip).toBeGreaterThan(0.3);
  });
  it('has its sockets, fixed to bones', () => {
    const joints = doc.getRoot().listSkins()[0]!.listJoints();
    for (const socket of cast.sockets) expect(joints, socket).toContain(node(`socket_${socket}`).getParentNode());
  });
  it.each([0, 1, 2])('has a fully weighted skin at level %i', (level) => {
    let loose = 0;
    for (const part of parts(level)) {
      expect(part.getAttribute('JOINTS_1')).toBeNull(); // at most four bones per vertex
      const weights = part.getAttribute('WEIGHTS_0')!;
      for (let i = 0; i < weights.getCount(); i++) if (Math.abs(weights.getElement(i, []).reduce((a, b) => a + b, 0) - 1) > 0.03) loose++;
    }
    expect(loose).toBe(0);
  });
  it('has a face with every shape that moods and speech use, if it is a person', () => {
    if (/^(crag|cadet|villager_[cd])/.test(name)) return;
    for (const level of [0, 1]) {
      const mesh = node(`${name}_FACE${level}`).getMesh()!;
      const shapes = mesh.getExtras().targetNames as string[];
      expect(SHAPES_USED.filter((s) => !shapes.includes(s))).toEqual([]);
      // Each shape does something, and none throws a point across the face
      for (const [i, shape] of shapes.entries()) {
        let most = 0;
        for (const part of mesh.listPrimitives()) {
          const by = part.listTargets()[i]!.getAttribute('POSITION')!;
          const scale = node(`${name}_FACE${level}`).getScale()[0]!;
          for (let k = 0; k < by.getCount(); k++) most = Math.max(most, Math.hypot(...(by.getElement(k, []) as number[])) * scale);
          expect(part.listTargets()[i]!.getAttribute('NORMAL'), shape).not.toBeNull();
        }
        expect(most, shape).toBeGreaterThan(0.0004);
        expect(most, shape).toBeLessThan(0.03);
      }
    }
    for (const bone of ['jaw', 'eye_L', 'eye_R']) expect(node(bone).getParentNode()!.getName()).toBe('head');
  });
  it('has the right size and faces +z', () => {
    const [bone, low, high] = cast.tall;
    expect(node(bone).getWorldTranslation()[1]).toBeGreaterThan(low);
    expect(node(bone).getWorldTranslation()[1]).toBeLessThan(high);
    for (const foot of cast.feet.slice(0, 2)) expect(node(foot).getWorldTranslation()[2]).toBeGreaterThan(name.startsWith('crag') ? 0.1 : 0);
    expect(node(cast.feet[0]!).getWorldTranslation()[0]).toBeGreaterThan(0); // left is +x
  });
  it('neither sinks into the ground nor floats above it', () => {
    for (const clip of cast.grounded) {
      const rest = Math.min(...cast.feet.map((f) => node(f).getWorldTranslation()[1]));
      for (let t = 0; t <= facts[clip]!.seconds; t += 1 / 15) {
        const lowest = Math.min(...cast.feet.map((f) => puppet.at(clip, t, node(f)).y));
        expect(lowest, `${clip} at ${t.toFixed(2)}`).toBeGreaterThan(rest - 0.035);
        expect(lowest, `${clip} at ${t.toFixed(2)}`).toBeLessThan(rest + 0.06);
      }
    }
  });
  it('does not slide its feet: on the ground they move back exactly as fast as the body goes ahead', () => {
    for (const clip of cast.moving) {
      const { seconds, speed } = facts[clip]!;
      for (const foot of cast.feet) {
        const step = 1 / 60;
        const track = Array.from({ length: Math.floor(seconds / step) }, (_, i) => puppet.at(clip, i * step, node(foot)));
        const low = Math.min(...track.map((p) => p.y));
        const speeds = track.slice(1).flatMap((p, i) => (p.y < low + 0.02 && track[i]!.y < low + 0.02 ? [(track[i]!.z - p.z) / step] : [])).sort((a, b) => a - b);
        expect(speeds.length, `${clip} ${foot}`).toBeGreaterThan(1);
        expect(Math.abs(speeds[speeds.length >> 1]! / speed! - 1), `${clip} ${foot}`).toBeLessThan(0.25);
      }
    }
  });
  it('loops without a jump', () => {
    for (const [clip, { loop, seconds }] of Object.entries(facts)) {
      if (!loop) continue;
      for (const joint of doc.getRoot().listSkins()[0]!.listJoints()) expect(puppet.at(clip, 0, joint).distanceTo(puppet.at(clip, seconds, joint)), `${clip} ${joint.getName()}`).toBeLessThan(0.012);
    }
  });
});

describe('Figure', () => {
  const model = () => {
    const [scene, rig, bone] = [new Group(), new Object3D(), new Object3D()];
    rig.name = 'kael_rig';
    rig.userData.clips = JSON.stringify({ walk: { seconds: 1, loop: true, speed: 1 }, kneel: { seconds: 1, loop: false } });
    bone.name = 'head';
    const socket = new Object3D();
    socket.name = 'socket_hand_R';
    scene.add(rig.add(bone.add(socket)));
    for (const level of [0, 1, 2]) rig.add(Object.assign(new Object3D(), { name: `kael_LOD${level}` }));
    const lift = (name: string, height: number) => new AnimationClip(name, 1, [new VectorKeyframeTrack('head.position', [0, 1], [0, 0, 0, 0, height, 0])]);
    return { scene, animations: [lift('walk', 1), lift('kneel', 4)] } as unknown as GLTF;
  };
  const camera = new PerspectiveCamera();

  it('returns nothing for a model that is not there', async () => {
    expect(await Figure.load('nobody')).toBeUndefined();
  });
  it('blends between clips and holds the end of one that does not loop', () => {
    const kael = new Figure('kael', model());
    const height = () => kael.object.getObjectByName('head')!.position.y;
    kael.play('walk');
    kael.update(0.5, camera);
    expect(height()).toBeCloseTo(0.5);
    kael.play('kneel', { fade: 0.2 });
    kael.update(0.1, camera);
    expect(height()).toBeCloseTo((0.6 + 0.4) / 2);
    kael.update(2, camera);
    expect(kael.finished).toBe(true);
    expect(height()).toBeCloseTo(4);
    kael.play('kneel', { rate: -1, fade: 0 });
    kael.update(0.75, camera);
    expect(height()).toBeCloseTo(1);
    expect(() => kael.play('dance')).toThrow(/dance/);
  });
  it('mixes looping clips by share, and leaves the mix for a single clip', () => {
    const kael = new Figure('kael', { ...model(), animations: [['low', 1], ['high', 3]].map(([name, height]) => new AnimationClip(name as string, 1, [new VectorKeyframeTrack('head.position', [0, 1], [0, height as number, 0, 0, height as number, 0])])) } as unknown as GLTF);
    const height = () => kael.object.getObjectByName('head')!.position.y;
    kael.mix({ low: 0.5, high: 0.5 });
    kael.step(0.1);
    expect(height()).toBeCloseTo(2);
    kael.play('low', { fade: 0 });
    kael.step(0.1);
    expect(height()).toBeCloseTo(1);
  });
  it('picks a level by distance and hands out sockets', () => {
    const kael = new Figure('kael', model());
    const shown = () => [0, 1, 2].filter((l) => kael.object.getObjectByName(`kael_LOD${l}`)!.visible);
    for (const [distance, level] of [[2, 0], [12, 1], [90, 2]] as const) {
      camera.position.z = distance;
      kael.update(0, camera);
      expect(shown()).toEqual([level]);
    }
    expect(kael.socket('hand_R')?.name).toBe('socket_hand_R');
    expect(kael.socket('tail')).toBeUndefined();
  });
});

describe("Vael's gear", () => {
  it.each([['gear_saddle', 16_000, ['socket_seat', 'socket_horn']], ['gear_saddle_cinder', 16_000, ['socket_seat', 'socket_horn']], ['gear_harness', 16_000, []], ['gear_tail_fin', 11_500, []], ['gear_winch', 11_500, ['socket_lantern_light']]] as const)('%s fits its budget and keeps its sockets', async (name, limit, sockets) => {
    await MeshoptDecoder.ready;
    const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read(`assets/processed/${name}.glb`);
    const nodes = doc.getRoot().listNodes();
    const triangles = [0, 1].map((level) => nodes.find((n) => n.getName() === `${name}_LOD${level}`)!.getMesh()!.listPrimitives().reduce((sum, p) => sum + p.getIndices()!.getCount() / 3, 0));
    expect(triangles[0]).toBeLessThanOrEqual(limit);
    expect(triangles[1]).toBeLessThan(triangles[0]! * 0.4);
    expect(sockets.filter((s) => !nodes.some((n) => n.getName() === s))).toEqual([]);
  });
});

describe('Things', () => {
  const read = async (name: string) => {
    await MeshoptDecoder.ready;
    return (await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read(`assets/processed/${name}.glb`)).getRoot();
  };
  it('the hatched shell is a cup and six loose pieces, light enough to lie about', async () => {
    const nodes = (await read('storm_egg_shell')).listNodes().map((n) => n.getName()).filter((n) => n.startsWith('storm_egg_'));
    expect(nodes.sort()).toEqual(['storm_egg_cup', ...[1, 2, 3, 4, 5, 6].map((i) => `storm_egg_piece_${i}`)]);
  });

  it.each([['storm_egg', [10_600, 1600, 300]], ['prow', [16_000, 4600, 950]], ['glider_pack', [11_000, 2700, 550]], ['kael_glider', [15_000, 7100, 7000]]] as const)('%s fits its budget', async (name, limits) => {
    const nodes = (await read(name)).listNodes();
    limits.forEach((limit, level) => expect(nodes.find((n) => n.getName() === `${name}_LOD${level}`)!.getMesh()!.listPrimitives().reduce((sum, p) => sum + p.getIndices()!.getCount() / 3, 0)).toBeLessThanOrEqual(limit));
  });
  it('the storm egg glows', async () => {
    expect((await read('storm_egg')).listMaterials().some((m) => m.getEmissiveTexture())).toBe(true);
  });
  it('the glider can fold, open and soar', async () => {
    const root = await read('kael_glider');
    const facts = JSON.parse(root.listNodes().find((n) => n.getName() === 'kael_glider_rig')!.getExtras().clips as string) as Record<string, ClipFacts>;
    expect(Object.keys(facts).sort()).toEqual(['folded', 'open', 'soar']);
    expect(root.listAnimations().map((a) => a.getName()).sort()).toEqual(['folded', 'open', 'soar']);
    expect([facts.open!.loop, facts.soar!.loop]).toEqual([false, true]);
  });
});

describe.each(['crimson_drake', 'cinder_blood'])('%s flies with the same code as Vael', (name) => {
  const read = async (file: string) => {
    await MeshoptDecoder.ready;
    return (await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read(`assets/processed/${file}.glb`)).getRoot();
  };
  it('has the same bones, sockets and growth stages', async () => {
    const [rival, vael] = [await read(name), await read('vael')];
    const parts = (root: typeof rival, own: string) => root.listNodes().map((n) => n.getName().replace(own, '')).sort();
    expect(parts(rival, name)).toEqual(parts(vael, 'vael'));
    const stages = (root: typeof rival, own: string) => root.listNodes().find((n) => n.getName() === `${own}_rig`)!.getExtras().stages;
    expect(stages(rival, name)).toEqual(stages(vael, 'vael'));
    expect(rival.listMaterials().map((m) => m.getName()).filter((m) => m.endsWith('_membrane'))).toEqual([`${name}_membrane`]);
  });
  it('keeps its belly when the legs fold back', async () => {
    const root = await read(name);
    const joints = root.listSkins()[0]!.listJoints().map((j) => /^(leg|talon)_/.test(j.getName()));
    const body = root.listNodes().find((n) => n.getName() === `${name}_LOD0`)!.getMesh()!.listPrimitives().find((p) => p.getMaterial()!.getName().endsWith('_skin'))!;
    const [at, bones, shares] = ['POSITION', 'JOINTS_0', 'WEIGHTS_0'].map((k) => body.getAttribute(k)!);
    let middle = 0, held = 0;
    for (let i = 0; i < at!.getCount(); i++) {
      if (Math.abs(at!.getElement(i, [])[0]!) > 0.004) continue;
      const share = shares!.getElement(i, []);
      middle++;
      if (bones!.getElement(i, []).reduce((sum, j, k) => sum + (joints[j] ? share[k]! : 0), 0) > 0.35) held++;
    }
    expect(middle).toBeGreaterThan(100);
    expect(held / middle).toBeLessThan(0.02);
  });
  it('fits the triangle budget', async () => {
    const nodes = (await read(name)).listNodes();
    [60_000, 21_000, 5500].forEach((limit, level) => expect(nodes.find((n) => n.getName() === `${name}_LOD${level}`)!.getMesh()!.listPrimitives().reduce((sum, p) => sum + p.getIndices()!.getCount() / 3, 0)).toBeLessThanOrEqual(limit));
  });
});

describe('the hatchling', () => {
  it('has the bones and sockets of the grown dragon, eyes that move, and few enough triangles', async () => {
    await MeshoptDecoder.ready;
    const read = async (file: string) => (await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read(`assets/processed/${file}.glb`)).getRoot();
    const [young, vael] = [await read('vael_hatchling'), await read('vael')];
    const names = young.listNodes().map((n) => n.getName().replace('vael_hatchling', 'vael'));
    expect(vael.listNodes().map((n) => n.getName()).filter((n) => !names.includes(n))).toEqual([]);
    expect(names).toEqual(expect.arrayContaining(['eye_L', 'eye_R']));
    expect(young.listMaterials().map((m) => m.getName()).sort()).toEqual(['vael_hatchling_eye', 'vael_hatchling_membrane', 'vael_hatchling_skin']);
    const count = (level: number) => young.listNodes().find((n) => n.getName() === `vael_hatchling_LOD${level}`)!.getMesh()!.listPrimitives().reduce((sum, p) => sum + p.getIndices()!.getCount() / 3, 0);
    expect(count(0)).toBeLessThanOrEqual(45_000);
    expect(count(1)).toBeLessThan(count(0) * 0.4);
  });
});
