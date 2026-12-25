import * as THREE from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import {
  Fn, abs, attribute, clamp, cos, mat3, normalLocal, normalize, positionGeometry, pow, sign, sin, texture, vec3,
} from 'three/tsl';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { fur, type Coat } from './fur';
import { loadAsset, pickLod } from './assets';
import { swellHeight } from '../rendering/sea';
import { Buildings } from './architecture';
import { GroundPatch, onSite, type Obstacle, type Site, type Spot } from './ground';
import type { WorldPart } from './index';
import { PlantCards } from './terrainPlants';
import { Instinct, type Act, type Habits } from './instinct';
import { rng } from './noise';
import { ZONES } from './zones';
import { OFTEN } from '../rendering/hold';

/**
 * Wild animals. Every pose follows from the time argument and the dragon's place, so captures repeat exactly.
 * Prey gives way when the dragon passes close and the lynx pack crouches; hunting and combat arrive in Milestone 3.
 */

type Vec3 = [number, number, number];

/** Where one animal is at a moment. swing and sway drive the shader that bends the body. */
export interface Pose {
  matrix: THREE.Matrix4;
  swing: number;
  sway: number;
}

/** glTF geometry with the node's scale applied and the packed integers turned back into floats. */
export function unpackGeometry(mesh: THREE.Mesh): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const [name, source] of Object.entries(mesh.geometry.attributes)) {
    const size = source.itemSize;
    const data = new Float32Array(source.count * size);
    for (let i = 0; i < source.count; i++) for (let c = 0; c < size; c++) data[i * size + c] = source.getComponent(i, c);
    out.setAttribute(name, new THREE.BufferAttribute(data, size));
  }
  out.setIndex(mesh.geometry.index);
  mesh.updateWorldMatrix(true, false);
  return out.applyMatrix4(mesh.matrixWorld);
}

type Bend = (p: ReturnType<typeof vec3>, swing: ReturnType<typeof vec3>['x'], sway: ReturnType<typeof vec3>['x']) => { offset: ReturnType<typeof vec3>; tilt: ReturnType<typeof vec3> };

/** A manta's wingbeat: a wave running out to the tips, with the ribbons trailing behind it. */
const wingbeat: Bend = (p, phase, depth) => {
  const s = abs(p.x).div(2.25);
  const lag = phase.sub(s.mul(1.35));
  const lift = pow(s, 1.7).mul(depth);
  const slope = pow(s, 0.7).mul(1.7).mul(sin(lag)).sub(pow(s, 1.7).mul(1.35).mul(cos(lag))).mul(depth).div(2.25).mul(sign(p.x));
  const tail = clamp(p.z.negate().sub(1.15).div(1.9), 0, 1);
  const wave = sin(phase.sub(tail.mul(4.2)));
  const offset = vec3(
    p.x.mul(lift).mul(sin(lag)).mul(-0.05).add(tail.mul(0.12).mul(sin(phase.mul(0.5).sub(tail.mul(3)).add(sign(p.x))))),
    lift.mul(sin(lag)).add(pow(tail, 1.3).mul(0.2).mul(wave)),
    0,
  );
  return { offset, tilt: vec3(slope.negate(), 0, 0) };
};

/** A swimming fish: a sideways wave that grows towards the tail, plus an overall curl while leaping. */
const swimming: Bend = (p, phase, curl) => {
  const back = clamp(p.z.negate().div(0.45).add(0.45), 0, 1);
  const reach = pow(back, 1.8).mul(0.05).add(0.004);
  const offset = vec3(reach.mul(sin(phase.sub(back.mul(5)))).add(curl.mul(back).mul(back).mul(0.09)), 0, 0);
  return { offset, tilt: vec3(0, 0, reach.mul(cos(phase.sub(back.mul(5)))).mul(9)) };
};

const frustum = new THREE.Frustum();
const projection = new THREE.Matrix4();
const ball = new THREE.Sphere();

/** Many copies of one animal, drawn in at most one call per level of detail. */
export class Herd extends THREE.Group {
  private readonly levels: { mesh: THREE.Mesh; geometry: THREE.InstancedBufferGeometry; data: THREE.InstancedInterleavedBuffer }[] = [];
  private readonly at = new THREE.Vector3();

  constructor(gltf: GLTF, name: string, private readonly size: number, private readonly switchAt: readonly number[], bend: Bend, material: THREE.Material) {
    super();
    for (let level = 0; level <= switchAt.length; level++) {
      const node = gltf.scene.getObjectByName(`${name}_LOD${level}`);
      if (!(node instanceof THREE.Mesh)) throw new Error(`${name}_LOD${level} is missing`);
      const base = unpackGeometry(node);
      const geometry = new THREE.InstancedBufferGeometry();
      geometry.setIndex(base.index);
      for (const key of ['position', 'normal', 'uv']) geometry.setAttribute(key, base.getAttribute(key));
      const data = new THREE.InstancedInterleavedBuffer(new Float32Array(size * 16), 16, 1).setUsage(OFTEN) as THREE.InstancedInterleavedBuffer;
      ['axisX', 'axisY', 'axisZ', 'place'].forEach((key, i) => geometry.setAttribute(key, new THREE.InterleavedBufferAttribute(data, 4, i * 4)));
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `${name}_herd_${level}`;
      mesh.frustumCulled = false; // The animals move, so the geometry's own bounds say nothing.
      mesh.visible = false;
      this.levels.push({ mesh, geometry, data });
      this.add(mesh);
    }
    // The matrix travels in four vec4s; the spare w slots carry the bend.
    (material as THREE.MeshStandardNodeMaterial).positionNode = Fn(() => {
      const x = attribute<'vec4'>('axisX', 'vec4'), y = attribute<'vec4'>('axisY', 'vec4');
      const z = attribute<'vec4'>('axisZ', 'vec4'), place = attribute<'vec4'>('place', 'vec4');
      const turn = mat3(x.xyz, y.xyz, z.xyz);
      const { offset, tilt } = bend(positionGeometry as never, x.w as never, y.w as never);
      normalLocal.assign(normalize(turn.mul(normalize(normalLocal.add(tilt.mul(abs(normalLocal.y).add(abs(normalLocal.x))))))));
      return turn.mul(positionGeometry.add(offset)).add(place.xyz);
    })();
  }

  /** Place every animal. A null pose hides that one. */
  update(camera: THREE.Camera, poses: (i: number) => Pose | null): void {
    const used = this.levels.map(() => 0);
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (let i = 0; i < this.size; i++) {
      const pose = poses(i);
      if (!pose || !frustum.intersectsSphere(ball.set(this.at.setFromMatrixPosition(pose.matrix), 3.5 * pose.matrix.getMaxScaleOnAxis()))) continue;
      const level = pickLod(this.at.setFromMatrixPosition(pose.matrix).distanceTo(camera.position), this.switchAt);
      const { array } = this.levels[level]!.data;
      const start = used[level]!++ * 16;
      pose.matrix.toArray(array as unknown as number[], start);
      array[start + 3] = pose.swing;
      array[start + 7] = pose.sway;
    }
    this.levels.forEach(({ mesh, geometry, data }, level) => {
      geometry.instanceCount = used[level]!;
      mesh.visible = used[level]! > 0;
      data.needsUpdate = true;
    });
  }
}

/** Copy a loaded material into a node material, so its position can be driven by a shader. */
function nodeMaterial(gltf: GLTF, name: string): THREE.MeshStandardNodeMaterial {
  const mesh = gltf.scene.getObjectByName(`${name}_LOD0`) as THREE.Mesh;
  const from = mesh.material as THREE.MeshStandardMaterial;
  const { map, normalMap, roughnessMap, metalnessMap, aoMap, emissiveMap, alphaTest, side } = from;
  return new THREE.MeshStandardNodeMaterial({
    map, normalMap, roughnessMap, metalnessMap, aoMap, emissiveMap, alphaTest, side,
    emissive: from.emissive.clone(), emissiveIntensity: from.emissiveIntensity,
  });
}

const UP = new THREE.Vector3(0, 1, 0);

/** Matrix for an animal that looks along its motion and banks into turns. */
export function facing(at: THREE.Vector3, ahead: THREE.Vector3, bank: number, scale: number): THREE.Matrix4 {
  const forward = ahead.clone().sub(at).normalize();
  const side = new THREE.Vector3().crossVectors(UP, forward).normalize();
  const up = new THREE.Vector3().crossVectors(forward, side);
  return new THREE.Matrix4().makeBasis(side, up, forward)
    .multiply(new THREE.Matrix4().makeRotationZ(bank)).scale(new THREE.Vector3(scale, scale, scale)).setPosition(at);
}

const TAU = Math.PI * 2;

const [ARCH_X, ARCH_Z] = ZONES.arches.centre;
export const RAY_SCHOOL = { count: 9, centre: [ARCH_X - 20, 984, ARCH_Z + 440] as Vec3, radius: [170, 500] as const, lap: 420 };

/** How strongly something at a distance is felt: 1 at the dragon, 0 from reach outwards. */
const alarm = (distance: number, reach: number) => (1 - THREE.MathUtils.smoothstep(distance, 0, reach));
const RAY_FEAR = 60, FISH_FEAR = 34;

/** A slow school that loops out through the hero arch and back over the clouds. */
export function rayPose(i: number, time: number, dragon: THREE.Vector3 | null = null): Pose {
  const random = rng(900 + i * 17);
  const place = { back: (i * 0.62 + random() * 0.5) * 0.045, wide: (random() - 0.5) * 90, high: (random() - 0.5) * 46, beat: random() * TAU, size: 1.05 + random() * 0.75 };
  const { centre, radius, lap } = RAY_SCHOOL;
  let fear = 0;
  const at = (t: number) => {
    const a = (t / lap) * TAU - 0.36 - place.back;
    const p = new THREE.Vector3(
      centre[0] + Math.sin(a) * (radius[0] + place.wide) + Math.sin(a * 5 + i) * 6,
      centre[1] + place.high + Math.sin(a * 3 + i * 1.7) * 9,
      centre[2] + Math.cos(a) * (radius[1] + place.wide * 0.5),
    );
    if (!dragon) return p;
    // The school parts around the dragon and closes again behind it.
    const away = p.clone().sub(dragon);
    fear = alarm(away.length(), RAY_FEAR);
    return p.addScaledVector(away.normalize(), fear * RAY_FEAR * 0.6);
  };
  // Beats come in slow bursts with long glides between them.
  const effort = 0.5 + 0.5 * Math.sin(time * 0.23 + place.beat * 2.1);
  const phase = time * (1.5 / place.size ** 0.5) + place.beat;
  const next = at(time + 1.5);
  const position = at(time);
  const matrix = facing(position, next, 0.2 + 0.05 * Math.sin(time * 0.3 + place.beat), place.size);
  position.y -= Math.sin(phase) * 0.16 * effort * place.size;
  return { matrix: matrix.setPosition(position), swing: phase, sway: 0.22 + 0.5 * Math.max(effort, fear) + 0.25 * fear };
}

const [SEA_X, SEA_Z] = ZONES.cloudsea.centre;
export const FISH_SHOAL = { count: 110, centre: [SEA_X - 58, 0, SEA_Z + 577] as Vec3, radius: [26, 126] as const, lap: 160 };
const GRAVITY = 9.81;

/** One fish of a shoal that skims the swell in waves of short leaps. Returns null while it is under water. */
export function fishPose(i: number, time: number, dragon: THREE.Vector3 | null = null): Pose | null {
  const random = rng(4000 + i * 31);
  const back = random() * 0.09, wide = (random() - 0.5) * 17, wait = 3.4 + random() * 2.2, speed = 5.2 + random() * 1.3, size = 2.0 + random() * 0.8;
  const { centre, radius, lap } = FISH_SHOAL;
  const track = (t: number): [number, number] => {
    const a = (t / lap) * TAU - 0.72 - back;
    return [centre[0] + Math.sin(a) * (radius[0] + wide), centre[2] + Math.cos(a) * (radius[1] + wide)];
  };
  // Leaps sweep from the front of the shoal to the back, a little out of step. A dragon overhead makes nearly all of them leap.
  const [sx, sz] = track(time);
  const fear = dragon ? alarm(Math.hypot(sx - dragon.x, dragon.y, sz - dragon.z), FISH_FEAR) : 0;
  const pause = fear > 0.15 ? wait * 0.42 : wait;
  const clock = time / pause + back * 14 + random() * 0.35;
  const started = (clock - Math.floor(clock)) * pause;
  const flight = (2 * speed) / GRAVITY;
  if (started > flight + 0.1) return null;
  const height = (s: number) => speed * s - (GRAVITY / 2) * s * s - 0.12;
  // The whole leap follows the shoal's heading at its start, at twice the shoal's own pace.
  const launch = time - started;
  const [x, z] = track(launch);
  const [nx, nz] = track(launch + 1);
  const pace = 3.8 / Math.max(Math.hypot(nx - x, nz - z), 1e-6);
  // Startled fish fan out, away from the shadow.
  const flee = dragon ? new THREE.Vector2(x - dragon.x, z - dragon.z).normalize().multiplyScalar(fear * 5) : new THREE.Vector2();
  const across = (s: number): [number, number] => [x + ((nx - x) * pace + flee.x) * s, z + ((nz - z) * pace + flee.y) * s];
  const surface = swellHeight(...across(started), time);
  const at = (s: number) => new THREE.Vector3(across(s)[0], surface + height(s), across(s)[1]);
  const roll = (random() - 0.5) * 1.1 * Math.sin((started / flight) * Math.PI);
  return { matrix: facing(at(started), at(started + 0.03), roll, size), swing: time * 21 + i, sway: (random() - 0.5) * 2 };
}

export interface ClipNames {
  crag_lynx: 'idle' | 'stalk' | 'run' | 'pounce' | 'hit';
  crag_ram: 'idle' | 'walk' | 'leap';
}

/** One clip in a mix: how far into it, in seconds, and how strongly it shows. */
export type Layer<K extends keyof ClipNames> = readonly [clip: ClipNames[K], time: number, weight: number];

export const COATS: Record<keyof ClipNames, Coat> = {
  crag_lynx: { long: 0.045, lie: [0, -0.45, -1], tint: [1.3, 1.22, 1.1], mapped: true },
  crag_ram: { long: 0.05, lie: [0, -1, -0.5], tint: [1.35, 1.2, 1.02] },
};

/** One rigged animal. Its pose is set outright each frame, never stepped, so a frame at any time is repeatable. */
export class Creature<K extends keyof ClipNames = keyof ClipNames> extends THREE.Group {
  private readonly mixer: THREE.AnimationMixer;
  private readonly clips: THREE.AnimationClip[];
  private readonly levels: THREE.Object3D[];
  /** The fur that goes with each of the finer levels. */
  private readonly hair: THREE.SkinnedMesh[] = [];

  constructor(gltf: GLTF, readonly kind: K, private readonly switchAt: readonly number[] = [10, 42]) {
    super();
    const body = clone(gltf.scene);
    this.add(body);
    this.clips = gltf.animations;
    this.mixer = new THREE.AnimationMixer(body);
    this.levels = [0, ...switchAt].map((_, level) => {
      const node = body.getObjectByName(`${kind}_LOD${level}`);
      if (!node) throw new Error(`${kind}_LOD${level} is missing`);
      node.visible = level === 0;
      node.traverse((child) => {
        child.receiveShadow = true;
        child.frustumCulled = false; // Its bounds do not follow the bones. Pack culls whole animals.
        // Hair is thinner than a pixel from a few metres away: a low cut-off keeps it whole. (Alpha to coverage sparkles.)
        const material = (child as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (material?.alphaTest) material.alphaTest = 0.22;
      });
      return node;
    });
    const plain = this.levels[1]!.getObjectByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh | undefined;
    if (plain && COATS[kind]) this.levels.slice(0, 2).forEach((node, level) => node.parent!.add(this.hair[level] = fur(plain, COATS[kind], level ? 3 : 7)));
  }

  duration(clip: ClipNames[K]): number {
    return this.find(clip).duration;
  }

  /** Strike a mix of clips. Times wrap round, so looping clips can be given any time. */
  pose(...layers: Layer<K>[]): void {
    this.mixer.stopAllAction();
    const total = layers.reduce((sum, [, , weight]) => sum + weight, 0);
    for (const [name, time, weight] of layers) {
      if (!weight) continue;
      const clip = this.find(name);
      const action = this.mixer.clipAction(clip).reset().play();
      action.setEffectiveWeight(weight / total);
      action.time = ((time % clip.duration) + clip.duration) % clip.duration;
    }
    this.mixer.update(0);
  }

  /** finest: the best level this animal may use, so that only one of a pack is drawn in full. */
  chooseLevel(camera: THREE.Camera, finest = 0): void {
    const chosen = Math.max(pickLod(this.getWorldPosition(new THREE.Vector3()).distanceTo(camera.position), this.switchAt), finest);
    this.levels.forEach((node, level) => {
      node.visible = level === chosen;
      if (this.hair[level]) this.hair[level].visible = node.visible;
    });
  }

  private find(name: string): THREE.AnimationClip {
    const clip = this.clips.find((c) => c.name === name);
    if (!clip) throw new Error(`${this.kind} has no clip called ${name}`);
    return clip;
  }
}

export async function loadCreature<K extends keyof ClipNames>(kind: K): Promise<Creature<K>> {
  return new Creature(await loadAsset(kind), kind);
}

interface Territory<K extends keyof ClipNames> {
  kind: K;
  /** Where they should live, best first. The nearest walkable, open ground to one of these is used. */
  near: readonly Vec3[];
  size: readonly number[];
  /** Places are metres from the middle of their ground. */
  habits: Habits;
  /** Which clips show an act. */
  act: (act: Act, seconds: Record<ClipNames[K], number>, clock: number) => Layer<K>[];
  /** Metres to add along the heading, for gaits that do not move evenly. */
  surge?: (act: Act) => number;
}

/** Crag-Lynx, Act I: a pack that prowls a shelf of the hero arch's towers. */
export const LYNX_PACK: Territory<'crag_lynx'> = {
  kind: 'crag_lynx',
  near: [[436, 956, -114], [554, 989, -111], [1297, 931, -223], [395, 1210, -131]],
  size: [1, 0.92, 1.06],
  habits: {
    route: [[-13, 0], [3, -3], [15, -1], [12, 5], [-1, 3]],
    rest: 7, pace: 0.4, watchAt: 130, fleeAt: 45, fleePace: 4.9, cover: [[16, -3], [-15, 6]],
  },
  act: ({ mood, progress, settled }, seconds, clock) => {
    // Hunters: they sink into a crouch and stare, and only give way when the dragon is on top of them.
    const crouch: Layer<'crag_lynx'> = ['stalk', seconds.stalk * 0.02, 0.8 * settled];
    if (mood === 'walk') return [['stalk', progress / 0.397, settled], ['idle', clock, 1 - settled]];
    if (mood === 'flee') return [['run', progress / 4.9, settled], ['stalk', 0, 1 - settled]];
    if (mood === 'rest') return [['idle', clock, settled], ['stalk', 0, 1 - settled]];
    return [crouch, ['idle', clock, 1 - 0.8 * settled]];
  },
};

const LEAP = 3.6;

/** The length of each bound, so that the last one ends exactly on the goal. */
const bound = (leg: number) => leg / Math.max(Math.round(leg / LEAP), 1);

/** Basalt Crag-Rams, Act II prey: a small herd on a ledge of Skarhold's tallest spire. */
export const RAM_HERD: Territory<'crag_ram'> = {
  kind: 'crag_ram',
  near: [[-1689, 666, 419], [-1774, 740, 138], [-1608, 378, 453], [-1391, 687, -54]],
  size: [1.05, 0.9, 0.96],
  habits: {
    route: [[-15, 6], [0, -8], [13, -10], [14, 0], [0, 9]],
    rest: 9, pace: 0.65, watchAt: 150, fleeAt: 70, fleePace: 3.2, cover: [[-17, 8], [15, -12]],
  },
  act: ({ mood, progress, leg, settled }, seconds, clock) => {
    if (mood === 'walk') return [['walk', progress / 0.651, settled], ['idle', clock, 1 - settled]];
    if (mood === 'flee') return [['leap', (progress / bound(leg)) * seconds.leap, 1]];
    if (mood === 'watch') return [['idle', 0.4 + 0.04 * Math.sin(clock * 2), 1]]; // Head up and still
    return [['idle', clock, 1]];
  },
  // Feet push off and land in place; all the ground is covered in the air.
  surge: ({ mood, progress, leg }) => {
    if (mood !== 'flee' || !leg) return 0;
    const step = bound(leg), u = (progress / step) % 1;
    return step * (THREE.MathUtils.smoothstep(u, 0.34, 0.8) - u);
  },
};

const PACK_RANGE = 320;

/** How far from a wanted spot to look for ground, and how far above or below it. */
const SEARCH = 70, STOREY = 24;

/** Each animal keeps its own side of the shared paths. */
const beside = ([x, z]: Spot, i: number): Spot => [x + (i - 1) * 1.7, z + (i - 1) * 1.9];

/** Every line that animals of a territory may walk or run along. */
function trails({ habits: { route, cover }, size }: Territory<keyof ClipNames>): [Spot, Spot][] {
  const legs = route.map((from, k): [Spot, Spot] => [from, route[(k + 1) % route.length]!]);
  const runs = cover.flatMap((to) => [...route, ...cover].filter((from) => from !== to).map((from): [Spot, Spot] => [from, to]));
  return [...legs, ...runs].flatMap(([a, b]) => size.map((_, i): [Spot, Spot] => [beside(a, i), beside(b, i)]));
}

/** Level, open ground near one of the wanted spots of a territory, clear of buildings and of anything taller than a bush. */
export function findGround(territory: Territory<keyof ClipNames>, world: THREE.Object3D): { ground: GroundPatch; site: Site } | undefined {
  const paths = trails(territory);
  const span = SEARCH + 26;
  for (const [x, y, z] of territory.near) {
    const wanted = new THREE.Vector3(x, y, z);
    const ground = new GroundPatch([x - span, z - span], [x + span, z + span]);
    ground.addRocks(world, y - STOREY, y + STOREY);
    const obstacles: Obstacle[] = [];
    world.traverse((o) => {
      if (o instanceof Buildings) obstacles.push(...o.bounds().map(({ centre, radius }) => ({ centre, radius: radius + 2 })));
      if (o instanceof PlantCards) {
        for (const { root, tall } of o.near(wanted, span * 1.5)) if (tall > 2.5) obstacles.push({ centre: root, radius: Math.min(1 + tall * 0.2, 4) });
      }
    });
    const site = ground.site(wanted, SEARCH, paths, obstacles);
    if (site) return { ground, site };
  }
  return undefined;
}

/** A few rigged animals that share a territory, each at its own point of the round. */
class Pack<K extends keyof ClipNames> extends THREE.Group {
  private readonly bodies: Creature<K>[];
  private readonly seconds: Record<ClipNames[K], number>;
  private home?: { ground: GroundPatch; middle: THREE.Vector3; instincts: Instinct[] };
  private surveyed = false;

  constructor(gltf: GLTF, private readonly territory: Territory<K>) {
    super();
    this.name = `${territory.kind}_pack`;
    this.seconds = Object.fromEntries(gltf.animations.map((a) => [a.name, a.duration])) as Record<ClipNames[K], number>;
    this.bodies = territory.size.map((s) => {
      const body = new Creature(gltf, territory.kind);
      body.scale.setScalar(s);
      this.add(body);
      return body;
    });
  }

  /** Terrain and buildings must be in place, so this waits until the camera first comes near. */
  private settle(world: THREE.Object3D): void {
    this.surveyed = true;
    const { habits, kind, size } = this.territory;
    const found = findGround(this.territory as unknown as Territory<keyof ClipNames>, world);
    if (!found) {
      console.warn(`No open ground for ${kind}`);
      return;
    }
    const n = habits.route.length;
    const instincts = size.map((_, i) => {
      const put = (p: Spot) => onSite(found.site, beside(p, i));
      // Each starts a place further round.
      return new Instinct({ ...habits, route: habits.route.map((_, k) => put(habits.route[(k + i * 2) % n]!)), cover: habits.cover.map(put) });
    });
    this.home = { ground: found.ground, middle: found.site.middle, instincts };
  }

  update(camera: THREE.Camera, time: number, dragon: THREE.Vector3 | null, world: THREE.Object3D): void {
    const wanted = this.territory.near.map((p) => new THREE.Vector3(...p));
    if (!this.surveyed && wanted.some((p) => camera.position.distanceTo(p) < PACK_RANGE + SEARCH)) this.settle(world);
    const { home } = this;
    this.visible = !!home && camera.position.distanceTo(home.middle) < PACK_RANGE;
    if (!home || !this.visible) return;
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const { act: show, surge } = this.territory;
    for (const [i, body] of this.bodies.entries()) {
      const act = home.instincts[i]!.act(time, dragon, home.middle.y);
      const ahead = surge?.(act) ?? 0;
      const [sin, cos] = [Math.sin(act.heading), Math.cos(act.heading)];
      const x = act.x + sin * ahead, z = act.z + cos * ahead;
      const front = home.ground.height(x + sin * 0.5, z + cos * 0.5), back = home.ground.height(x - sin * 0.5, z - cos * 0.5);
      const y = (front + back) / 2;
      // Better no animal than one in the air.
      body.visible = Number.isFinite(y) && frustum.intersectsSphere(new THREE.Sphere(new THREE.Vector3(x, y + 0.8, z), 2));
      if (!body.visible) continue;
      body.position.set(x, y, z);
      body.rotation.set(-Math.atan2(front - back, 1), act.heading, 0, 'YXZ');
      body.pose(...show(act, this.seconds, time + i * 37.7));
    }
    const near = this.bodies.filter((b) => b.visible).sort((a, b) => a.position.distanceTo(camera.position) - b.position.distanceTo(camera.position));
    near.forEach((body, i) => body.chooseLevel(camera, i ? 1 : 0));
  }
}

/** Where the dragon is, or null when this view has none. */
function dragonFinder(from: THREE.Object3D): () => THREE.Vector3 | null {
  let rig: THREE.Object3D | undefined;
  const at = new THREE.Vector3();
  return () => {
    if (!rig) {
      let root = from;
      while (root.parent) root = root.parent;
      rig = root.getObjectByName('vael_rig');
    }
    for (let o: THREE.Object3D | null | undefined = rig; o; o = o.parent) if (!o.visible) return null;
    return rig ? rig.getWorldPosition(at) : null;
  };
}

/** So many Glimmer-Rays with beating wings, to be placed by whoever asks for them. */
export function rayHerd(ray: GLTF, count: number): Herd {
  const raySkin = nodeMaterial(ray, 'glimmer_ray');
  // Thin fins let the sky through, but the body still hides what is behind it.
  raySkin.transparent = true;
  raySkin.depthWrite = true;
  const paint = texture(raySkin.map!);
  raySkin.emissiveNode = texture(raySkin.emissiveMap!).rgb.mul(raySkin.emissiveIntensity * 1.4)
    .add(paint.rgb.mul(paint.a.oneMinus()).mul(0.5));
  return new Herd(ray, 'glimmer_ray', count, [30, 170], wingbeat, raySkin);
}

export async function buildWildlife(): Promise<WorldPart> {
  const [ray, fish, lynx, ram] = await Promise.all(['glimmer_ray', 'silverfin', 'crag_lynx', 'crag_ram'].map(loadAsset)) as [GLTF, GLTF, GLTF, GLTF];
  const object = new THREE.Group();
  object.name = 'wildlife';

  const school = rayHerd(ray, RAY_SCHOOL.count);

  const fishSkin = nodeMaterial(fish, 'silverfin');
  // There is no reflection map to mirror yet, so silver has to come mostly from its own paint.
  fishSkin.metalness = 0.3;
  fishSkin.emissiveNode = texture(fishSkin.map!).rgb.mul(0.22);
  const shoal = new Herd(fish, 'silverfin', FISH_SHOAL.count, [6, 22], swimming, fishSkin);
  const pack = new Pack(lynx, LYNX_PACK), herd = new Pack(ram, RAM_HERD);
  object.add(school, shoal, pack, herd);

  const rayHome = new THREE.Vector3(...RAY_SCHOOL.centre), fishHome = new THREE.Vector3(...FISH_SHOAL.centre);
  const findDragon = dragonFinder(object);
  return {
    object,
    update: (camera, time) => {
      const dragon = findDragon();
      school.visible = camera.position.distanceTo(rayHome) < 2200;
      if (school.visible) school.update(camera, (i) => rayPose(i, time, dragon));
      shoal.visible = camera.position.distanceTo(fishHome) < 420;
      if (shoal.visible) shoal.update(camera, (i) => fishPose(i, time, dragon));
      const world = object.parent ?? object;
      pack.update(camera, time, dragon, world);
      herd.update(camera, time, dragon, world);
    },
  };
}
