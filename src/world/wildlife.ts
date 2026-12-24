import * as THREE from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import {
  Fn, abs, attribute, clamp, cos, mat3, normalLocal, normalize, positionGeometry, pow, sign, sin, texture, vec3,
} from 'three/tsl';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { loadAsset, pickLod } from './assets';
import type { WorldPart } from './index';
import { rng } from './noise';
import { ZONES } from './zones';

/**
 * Ambient life. Every pose is a pure function of the time argument, so captures repeat exactly.
 * Hunting, fleeing and combat arrive in Milestone 3.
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
      const data = new THREE.InstancedInterleavedBuffer(new Float32Array(size * 16), 16, 1).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedInterleavedBuffer;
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
    for (let i = 0; i < this.size; i++) {
      const pose = poses(i);
      if (!pose) continue;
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
function facing(at: THREE.Vector3, ahead: THREE.Vector3, bank: number, scale: number): THREE.Matrix4 {
  const forward = ahead.clone().sub(at).normalize();
  const side = new THREE.Vector3().crossVectors(UP, forward).normalize();
  const up = new THREE.Vector3().crossVectors(forward, side);
  return new THREE.Matrix4().makeBasis(side, up, forward)
    .multiply(new THREE.Matrix4().makeRotationZ(bank)).scale(new THREE.Vector3(scale, scale, scale)).setPosition(at);
}

const TAU = Math.PI * 2;

const [ARCH_X, ARCH_Z] = ZONES.arches.centre;
export const RAY_SCHOOL = { count: 9, centre: [ARCH_X - 20, 984, ARCH_Z + 440] as Vec3, radius: [170, 500] as const, lap: 420 };

/** A slow school that loops out through the hero arch and back over the clouds. */
export function rayPose(i: number, time: number): Pose {
  const random = rng(900 + i * 17);
  const place = { back: (i * 0.62 + random() * 0.5) * 0.045, wide: (random() - 0.5) * 90, high: (random() - 0.5) * 46, beat: random() * TAU, size: 1.05 + random() * 0.75 };
  const { centre, radius, lap } = RAY_SCHOOL;
  const at = (t: number) => {
    const a = (t / lap) * TAU - 0.36 - place.back;
    return new THREE.Vector3(
      centre[0] + Math.sin(a) * (radius[0] + place.wide) + Math.sin(a * 5 + i) * 6,
      centre[1] + place.high + Math.sin(a * 3 + i * 1.7) * 9,
      centre[2] + Math.cos(a) * (radius[1] + place.wide * 0.5),
    );
  };
  // Beats come in slow bursts with long glides between them.
  const effort = 0.5 + 0.5 * Math.sin(time * 0.23 + place.beat * 2.1);
  const phase = time * (1.5 / place.size ** 0.5) + place.beat;
  const position = at(time);
  const matrix = facing(position, at(time + 1.5), 0.2 + 0.05 * Math.sin(time * 0.3 + place.beat), place.size);
  position.y -= Math.sin(phase) * 0.16 * effort * place.size;
  return { matrix: matrix.setPosition(position), swing: phase, sway: 0.22 + 0.5 * effort };
}

const [SEA_X, SEA_Z] = ZONES.cloudsea.centre;
export const FISH_SHOAL = { count: 150, centre: [SEA_X - 58, 0, SEA_Z + 577] as Vec3, radius: [26, 126] as const, lap: 160 };
const GRAVITY = 9.81;

/** One fish of a shoal that skims the swell in waves of short leaps. Returns null while it is under water. */
export function fishPose(i: number, time: number): Pose | null {
  const random = rng(4000 + i * 31);
  const back = random() * 0.09, wide = (random() - 0.5) * 17, wait = 3.4 + random() * 2.2, speed = 3.6 + random() * 1.1, size = 1.25 + random() * 0.75;
  const { centre, radius, lap } = FISH_SHOAL;
  const track = (t: number): [number, number] => {
    const a = (t / lap) * TAU - 0.72 - back;
    return [centre[0] + Math.sin(a) * (radius[0] + wide), centre[2] + Math.cos(a) * (radius[1] + wide)];
  };
  // Leaps sweep from the front of the shoal to the back, a little out of step.
  const clock = time / wait + back * 14 + random() * 0.35;
  const started = (clock - Math.floor(clock)) * wait;
  const flight = (2 * speed) / GRAVITY;
  if (started > flight + 0.1) return null;
  const height = (s: number) => speed * s - (GRAVITY / 2) * s * s - 0.12;
  // The whole leap follows the shoal's heading at its start, at twice the shoal's own pace.
  const launch = time - started;
  const [x, z] = track(launch);
  const [nx, nz] = track(launch + 1);
  const pace = 3.4 / Math.max(Math.hypot(nx - x, nz - z), 1e-6);
  const at = (s: number) => new THREE.Vector3(x + (nx - x) * pace * s, height(s), z + (nz - z) * pace * s);
  const roll = (random() - 0.5) * 1.1 * Math.sin((started / flight) * Math.PI);
  return { matrix: facing(at(started), at(started + 0.03), roll, size), swing: time * 21 + i, sway: (random() - 0.5) * 2 };
}

export interface ClipNames {
  crag_lynx: 'idle' | 'stalk' | 'run' | 'pounce' | 'hit';
  crag_ram: 'idle' | 'walk' | 'leap';
}

/** One rigged animal. Not placed in the world yet: Milestone 3 decides where they go and what they do. */
export class Creature<K extends keyof ClipNames = keyof ClipNames> extends THREE.Group {
  private readonly mixer: THREE.AnimationMixer;
  private readonly clips: THREE.AnimationClip[];
  private readonly levels: THREE.Object3D[];
  private current = '';

  constructor(gltf: GLTF, readonly kind: K, private readonly switchAt: readonly number[] = [14, 45]) {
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
        child.castShadow = child.receiveShadow = true;
        // Hair is thinner than a pixel from a few metres away: a low cut-off and soft edges keep it from breaking into dots.
        const material = (child as THREE.Mesh).material as THREE.Material | undefined;
        if (material?.alphaTest) {
          material.alphaTest = 0.22;
          material.alphaToCoverage = true;
        }
      });
      return node;
    });
  }

  duration(clip: ClipNames[K]): number {
    return this.find(clip).duration;
  }

  /** Strike the pose of a clip at a time in seconds. Looping clips wrap; the rest hold their last frame. */
  pose(clip: ClipNames[K], time: number, loop = true): void {
    if (clip !== this.current) {
      this.mixer.stopAllAction();
      this.mixer.clipAction(this.find(clip)).reset().play();
      this.current = clip;
    }
    const length = this.duration(clip);
    this.mixer.setTime(loop ? ((time % length) + length) % length : Math.min(Math.max(time, 0), length - 1e-4));
  }

  chooseLevel(camera: THREE.Camera): void {
    const chosen = pickLod(this.getWorldPosition(new THREE.Vector3()).distanceTo(camera.position), this.switchAt);
    this.levels.forEach((node, level) => {
      node.visible = level === chosen;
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

export async function buildWildlife(): Promise<WorldPart> {
  const [ray, fish] = await Promise.all([loadAsset('glimmer_ray'), loadAsset('silverfin')]);
  const object = new THREE.Group();
  object.name = 'wildlife';

  const raySkin = nodeMaterial(ray, 'glimmer_ray');
  // Thin fins let the sky through, but the body still hides what is behind it.
  raySkin.transparent = true;
  raySkin.depthWrite = true;
  const paint = texture(raySkin.map!);
  raySkin.emissiveNode = texture(raySkin.emissiveMap!).rgb.mul(raySkin.emissiveIntensity * 1.4)
    .add(paint.rgb.mul(paint.a.oneMinus()).mul(0.5));
  const school = new Herd(ray, 'glimmer_ray', RAY_SCHOOL.count, [45, 260], wingbeat, raySkin);

  const fishSkin = nodeMaterial(fish, 'silverfin');
  // There is no reflection map to mirror yet, so silver has to come mostly from its own paint.
  fishSkin.metalness = 0.3;
  fishSkin.emissiveNode = texture(fishSkin.map!).rgb.mul(0.22);
  const shoal = new Herd(fish, 'silverfin', FISH_SHOAL.count, [9, 34], swimming, fishSkin);
  object.add(school, shoal);

  const rayHome = new THREE.Vector3(...RAY_SCHOOL.centre), fishHome = new THREE.Vector3(...FISH_SHOAL.centre);
  return {
    object,
    update: (camera, time) => {
      school.visible = camera.position.distanceTo(rayHome) < 2200;
      if (school.visible) school.update(camera, (i) => rayPose(i, time));
      shoal.visible = camera.position.distanceTo(fishHome) < 420;
      if (shoal.visible) shoal.update(camera, (i) => fishPose(i, time));
    },
  };
}
