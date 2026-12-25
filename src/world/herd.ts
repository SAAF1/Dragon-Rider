import { atOnce } from '../core/slices';
import * as THREE from 'three/webgpu';
import { attribute, Fn, int, ivec2, normalLocal, positionGeometry, normalGeometry, textureLoad, vec3, vec4 } from 'three/tsl';
import { skinFor, wholeLevel } from '../characters/oneSkin';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { HERO_LAYER } from '../rendering/atmosphere';
import { pickLod } from './assets';

/** Pictures of the skeleton per second of a clip. Between two of them the graphics chip blends. */
const RATE = 20;

/** Bends the skeleton after a clip has posed it. t runs from 0 to 1 through the clip. */
export type Bend = (bones: Bones, t: number) => void;
/** A clip made of another one: slower, or bent into something new. */
export interface Extra { from: string; seconds?: number; bend?: Bend }

const q = new THREE.Quaternion(), parent = new THREE.Quaternion(), dir = new THREE.Vector3(), was = new THREE.Vector3();

/** Bones by name, moved in the model's own directions: x to its left, y up, z ahead. */
export class Bones {
  constructor(private readonly root: THREE.Object3D) {}

  get(name: string): THREE.Object3D {
    const bone = this.root.getObjectByName(name);
    if (!bone) throw new Error(`no bone called ${name}`);
    return bone;
  }

  /** Turn a bone so that it points along a direction. */
  aim(name: string, x: number, y: number, z: number, share = 1): void {
    const bone = this.get(name);
    bone.updateWorldMatrix(true, false);
    was.set(0, 1, 0).applyQuaternion(bone.getWorldQuaternion(q));
    this.swing(bone, q.setFromUnitVectors(was, dir.set(x, y, z).normalize()), share);
  }

  /** Turn a bone about the model's own axes, in degrees. Positive x nods forwards, positive y turns left. */
  turn(name: string, x: number, y = 0, z = 0): void {
    const bone = this.get(name);
    bone.updateWorldMatrix(true, false);
    this.swing(bone, q.setFromEuler(new THREE.Euler(x * THREE.MathUtils.DEG2RAD, y * THREE.MathUtils.DEG2RAD, z * THREE.MathUtils.DEG2RAD)), 1);
  }

  private swing(bone: THREE.Object3D, by: THREE.Quaternion, share: number): void {
    const change = by.clone();
    if (share < 1) change.slerp(new THREE.Quaternion(), 1 - share);
    bone.parent!.getWorldQuaternion(parent);
    bone.quaternion.premultiply(parent.clone().invert().multiply(change).multiply(parent));
  }
}

interface Clip { row: number; frames: number; seconds: number; loop: boolean; speed: number }

/** One member of a herd, as it is to be drawn. */
export interface Member {
  position: THREE.Vector3;
  heading: number;
  size: number;
  /** Multiplies the colour of the clothes. */
  tint: THREE.Color;
  /** Multiplies the grey of hair and beard. Without it they keep the colour of the model. */
  hair?: THREE.Color | undefined;
  /** How dark the skin is, 0 as in the model to 1, and how stout the body, from -1 to 1. */
  tone: number;
  stout: number;
  play(clip: string, options?: { rate?: number; fade?: number; at?: number }): void;
  readonly clip: string;
  /** Seconds into the clip. */
  readonly seconds: number;
  hidden: boolean;
}

class One implements Member {
  position = new THREE.Vector3();
  heading = 0;
  size = 1;
  tint = new THREE.Color(1, 1, 1);
  hair?: THREE.Color | undefined;
  tone = 0;
  stout = 0;
  hidden = false;
  clip = '';
  seconds = 0;
  rate = 1;
  before?: { clip: string; seconds: number };
  fade = 0;
  fading = 1;
  constructor(readonly clips: ReadonlyMap<string, Clip>) {}

  play(clip: string, { rate = 1, fade = 0.35, at = 0 }: { rate?: number; fade?: number; at?: number } = {}): void {
    this.rate = rate;
    if (clip === this.clip) return;
    if (!this.clips.has(clip)) throw new Error(`no clip called ${clip}`);
    this.before = this.clip && fade ? { clip: this.clip, seconds: this.seconds } : undefined;
    this.clip = clip;
    this.seconds = at;
    this.fade = 0;
    this.fading = fade;
  }

  step(dt: number): void {
    this.seconds += dt * this.rate;
    this.fade += dt;
    if (this.before && this.fade >= this.fading) this.before = undefined;
  }

  /** The two rows of the picture to blend, and how much of the second. */
  rows(out: THREE.Vector4): void {
    const row = (name: string, seconds: number) => {
      const clip = this.clips.get(name)!, at = clip.loop ? (seconds / clip.seconds) % 1 : Math.min(seconds / clip.seconds, 1);
      return { clip, frame: at * (clip.frames - 1) };
    };
    const { clip, frame } = row(this.clip, this.seconds);
    if (this.before) {
      const last = row(this.before.clip, this.before.seconds), share = THREE.MathUtils.smoothstep(this.fade / this.fading, 0, 1);
      out.set(last.clip.row + Math.round(last.frame), clip.row + Math.round(frame), share, this.size);
    } else {
      const low = Math.min(Math.floor(frame), clip.frames - 1);
      out.set(clip.row + low, clip.row + Math.min(low + 1, clip.frames - 1), frame - low, this.size);
    }
  }
}

/** The same skin with fewer triangles. Call MeshoptSimplifier.ready first. */
function thinned(skin: THREE.SkinnedMesh, share: number): THREE.SkinnedMesh {
  const { geometry } = skin, at = geometry.attributes.position as THREE.BufferAttribute, flat = new Float32Array(at.count * 3), p = new THREE.Vector3();
  for (let i = 0; i < at.count; i++) p.fromBufferAttribute(at, i).toArray(flat, i * 3);
  const [index] = MeshoptSimplifier.simplify(new Uint32Array(geometry.index!.array), flat, 3, Math.floor((geometry.index!.count * share) / 3) * 3, 0.05, ['Permissive']);
  const fewer = new THREE.BufferGeometry();
  for (const [key, value] of Object.entries(geometry.attributes)) fewer.setAttribute(key, value);
  fewer.setIndex(new THREE.BufferAttribute(index, 1));
  return new THREE.SkinnedMesh(fewer, skin.material);
}

/** What sets one member off from the next, for the material. hair is negative where the model's own colour stays; head is 1 on the head. */
export interface Own { tint: THREE.Node<'vec3'>; tone: THREE.Node<'float'>; hair: THREE.Node<'vec3'>; head: THREE.Node<'float'> }
/** Metres by which the trunk grows in every direction for the stoutest. */
const STOUT = 0.045;
/** For every corner: how much of the weight it takes on, and how much it belongs to the head. */
function partsOf({ geometry }: THREE.SkinnedMesh, bones: readonly string[]): THREE.BufferAttribute {
  const index = geometry.attributes.skinIndex!, weight = geometry.attributes.skinWeight!, out = new Float32Array(index.count * 2);
  const round = bones.map((name) => (/^(spine_01|spine_02|hips)/.test(name) ? 1 : /^spine/.test(name) ? 0.6 : /^(thigh|upper_arm|clavicle)/.test(name) ? 0.35 : /^neck/.test(name) ? 0.2 : 0));
  for (let i = 0; i < index.count; i++) for (let k = 0; k < 4; k++) {
    const bone = index.getComponent(i, k), share = weight.getComponent(i, k);
    out[i * 2]! += share * round[bone]!;
    if (/^(head|jaw|eye)/.test(bones[bone]!)) out[i * 2 + 1]! += share;
  }
  return new THREE.BufferAttribute(out, 2);
}

/** Posing every clip takes a moment, so herds of the same model share the outcome. */
interface Posed { clips: Map<string, Clip>; points: Map<string, Float32Array>; map: THREE.DataTexture; skins: THREE.SkinnedMesh[]; bones: readonly string[] }
const POSED = new Map<string, Posed>();

/** Pose a model's clips, which takes a while. Once done, its herds are quickly made. */
export function* posed(name: string, model: GLTF, extras: Record<string, Extra>, points: readonly string[]): Generator<unknown, Posed, void> {
  const known = POSED.get(name);
  if (known) return known;
  const clips = new Map<string, Clip>(), marks = new Map<string, Float32Array>();
  const body = clone(model.scene);
  body.updateMatrixWorld(true);
  const facts = JSON.parse((body.getObjectByName(`${name}_rig`)?.userData.clips as string | undefined) ?? '{}') as Record<string, { seconds: number; loop: boolean; speed?: number }>;
  const skins = [0, 1, 2].map((i) => wholeLevel(body, name, i));
  const { skeleton } = skins[0]!, count = skeleton.bones.length;

  // Pose every clip at every moment and note where the bones are
  const wanted = new Map<string, Extra>([...Object.keys(facts).map((clip): [string, Extra] => [clip, { from: clip }]), ...Object.entries(extras)]);
  let height = 0;
  for (const [clip, { from, seconds = facts[from]!.seconds }] of wanted) {
    const frames = Math.max(2, Math.round(seconds * RATE) + 1);
    clips.set(clip, { row: height, frames, seconds, loop: facts[from]!.loop, speed: facts[from]!.speed ?? 1 });
    height += frames;
  }
  const data = new Float32Array(count * 3 * height * 4), mixer = new THREE.AnimationMixer(body), bones = new Bones(body), m = new THREE.Matrix4();
  const rest = skeleton.bones.map((b) => ({ b, p: b.position.clone(), r: b.quaternion.clone() }));
  for (const point of points) marks.set(point, new Float32Array(height * 16));
  for (const [clip, { from, bend }] of wanted) {
    const { row, frames } = clips.get(clip)!;
    mixer.stopAllAction();
    for (const { b, p, r } of rest) { b.position.copy(p); b.quaternion.copy(r); }
    const action = mixer.clipAction(THREE.AnimationClip.findByName(model.animations, from)!).reset().play();
    const long = action.getClip().duration;
    for (let f = 0; f < frames; f++) {
      const t = f / (frames - 1);
      action.time = Math.min(t * long, long - 1e-4);
      mixer.update(0);
      bend?.(bones, t);
      body.updateMatrixWorld(true);
      skeleton.bones.forEach((bone, i) => {
        const e = m.multiplyMatrices(bone.matrixWorld, skeleton.boneInverses[i]!).elements;
        for (let k = 0; k < 3; k++) data.set([e[k]!, e[k + 4]!, e[k + 8]!, e[k + 12]!], ((row + f) * count * 3 + i * 3 + k) * 4);
      });
      for (const [point, all] of marks) all.set(bones.get(point).matrixWorld.elements, (row + f) * 16);
      // Bent bones would be bent again: the mixer only writes what has changed
      for (const { b, p, r } of rest) { b.position.copy(p); b.quaternion.copy(r); }
      mixer.stopAllAction();
      action.reset().play();
      if (f % 4 === 3) yield;
    }
    yield;
  }
  const map = new THREE.DataTexture(data, count * 3, height, THREE.RGBAFormat, THREE.FloatType);
  map.needsUpdate = true;
  yield;
  // Between the textured models and the one for afar, one with a fifth of the triangles: it shares the corners of the second
  const light = body.getObjectByName(`${name}_CROWD`);
  skins.splice(2, 0, light ? skinFor(skins[0]!, light) : thinned(skins[1]!, 0.22));
  const made = { clips, points: marks, map, skins, bones: skeleton.bones.map((b) => b.name) };
  POSED.set(name, made);
  return made;
}

const frustum = new THREE.Frustum(), projection = new THREE.Matrix4(), ball = new THREE.Sphere(), rows = new THREE.Vector4(), here = new THREE.Vector3();

/**
 * Many copies of one animated model in a handful of draw calls. All clips are posed once and written into a picture, from which the graphics
 * chip bends each copy by itself, so that a crowd costs the processor almost nothing.
 */
export class Herd extends THREE.Group {
  readonly members: One[] = [];
  readonly clips: ReadonlyMap<string, Clip>;
  private readonly levels: THREE.Mesh[] = [];
  private readonly caster: THREE.Mesh;
  private readonly place: THREE.InstancedBufferAttribute[] = [];
  private readonly pose: THREE.InstancedBufferAttribute[] = [];
  private readonly tints: THREE.InstancedBufferAttribute[] = [];
  private readonly looks: THREE.InstancedBufferAttribute[] = [];
  /** Where a hand is, or any other point of the skeleton, in every row: for things that are carried. */
  private readonly points: ReadonlyMap<string, Float32Array>;

  /** switchAt: metres where simpler models take over. look turns the model's own material into the one to draw with, given the tint. */
  constructor(name: string, model: GLTF, private readonly most: number, private readonly options: {
    extras?: Record<string, Extra>; points?: readonly string[]; switchAt?: readonly number[]; until?: number;
    look?: (source: THREE.MeshStandardMaterial, own: Own) => THREE.Material;
  } = {}) {
    super();
    const { clips, points, map, skins, bones } = atOnce(posed(name, model, options.extras ?? {}, options.points ?? []));
    this.clips = clips;
    this.points = points;

    const place = attribute<'vec4'>('place', 'vec4'), pose = attribute<'vec4'>('pose', 'vec4'), tint = attribute<'vec4'>('tint', 'vec4'), looks = attribute<'vec4'>('looks', 'vec4'), part = attribute<'vec2'>('part', 'vec2');
    const own: Own = { tint: tint.xyz as unknown as THREE.Node<'vec3'>, tone: tint.w as unknown as THREE.Node<'float'>, hair: looks.xyz as unknown as THREE.Node<'vec3'>, head: part.y as unknown as THREE.Node<'float'> };
    const moved = (scale: number) => Fn(() => {
      const index = attribute<'uvec4'>('skinIndex', 'uvec4'), weight = attribute<'vec4'>('skinWeight', 'vec4');
      const a = vec4(0).toVar(), b = vec4(0).toVar(), c = vec4(0).toVar();
      for (const bone of ['x', 'y', 'z', 'w'] as const) {
        const at = int(index[bone]).mul(3), w = weight[bone];
        for (const [row, share] of [[int(pose.x.add(0.5)), pose.z.oneMinus()], [int(pose.y.add(0.5)), pose.z]] as const) {
          const by = w.mul(share);
          a.addAssign(textureLoad(map, ivec2(at, row)).mul(by));
          b.addAssign(textureLoad(map, ivec2(at.add(1), row)).mul(by));
          c.addAssign(textureLoad(map, ivec2(at.add(2), row)).mul(by));
        }
      }
      const p = vec4(positionGeometry, 1), n = vec4(normalGeometry, 0), sin = place.w.sin(), cos = place.w.cos();
      const leaning = vec3(a.dot(n), b.dot(n), c.dot(n)).toVar();
      // Weight sits on the trunk, and a little of it on the limbs
      const bent = vec3(a.dot(p), b.dot(p), c.dot(p)).add(leaning.normalize().mul(looks.w.mul(part.x).mul(STOUT))).mul(pose.w).mul(scale);
      const round = (v: THREE.Node<'vec3'>) => vec3(v.x.mul(cos).add(v.z.mul(sin)), v.y, v.z.mul(cos).sub(v.x.mul(sin)));
      (normalLocal as unknown as { assign(n: unknown): void }).assign(round(leaning as unknown as THREE.Node<'vec3'>).normalize());
      return round(bent as unknown as THREE.Node<'vec3'>).add(place.xyz);
    })();
    const make = (skin: THREE.SkinnedMesh, material: THREE.Material): THREE.Mesh => {
      const geometry = new THREE.InstancedBufferGeometry();
      
      geometry.index = skin.geometry.index;
      for (const [key, value] of Object.entries(skin.geometry.attributes)) geometry.setAttribute(key, value);
      const mine = (list: THREE.InstancedBufferAttribute[], key: string, size: number) => {
        const values = new THREE.InstancedBufferAttribute(new Float32Array(most * size), size);
        values.setUsage(THREE.DynamicDrawUsage);
        list.push(values);
        geometry.setAttribute(key, values);
      };
      mine(this.place, 'place', 4);
      mine(this.pose, 'pose', 4);
      mine(this.tints, 'tint', 4);
      mine(this.looks, 'looks', 4);
      geometry.setAttribute('part', partsOf(skin, bones));
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.add(mesh);
      return mesh;
    };
    const known = new Map<THREE.Material, THREE.Material>();
    for (const skin of skins) {
      const source = skin.material as THREE.MeshStandardMaterial;
      let material = known.get(source);
      if (!material) {
        material = options.look?.(source, own) ?? new THREE.MeshStandardNodeMaterial().copy(source as never);
        (material as THREE.MeshStandardNodeMaterial).positionNode = moved(1) as unknown as THREE.Node<'vec3'>;
        known.set(source, material);
      }
      const mesh = make(skin, material);
      this.levels.push(mesh);
    }
    // The simplest model is good enough for shadows
    this.caster = make(skins[3]!, known.get(skins[3]!.material as THREE.Material)!);
    this.caster.castShadow = true;
    this.caster.layers.set(HERO_LAYER);
  }

  join(): Member {
    const one = new One(this.clips);
    if (this.members.length >= this.most) throw new Error('the herd is full');
    this.members.push(one);
    one.play('idle', { fade: 0 });
    return one;
  }

  /** Where a point of the skeleton is, such as a hand, for one member just now. */
  point(name: string, member: Member, out: THREE.Matrix4): THREE.Matrix4 {
    const all = this.points.get(name)!, one = member as One;
    one.rows(rows);
    out.fromArray(all, (rows.z > 0.5 ? rows.y : rows.x) * 16);
    out.premultiply(new THREE.Matrix4().compose(one.position, q.setFromAxisAngle(dir.set(0, 1, 0), one.heading), was.setScalar(one.size)));
    return out;
  }

  /** The finest level to draw. */
  finest = 0;

  update(dt: number, camera: THREE.Camera): void {
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const { switchAt = [1.7, 5, 20], until = 130 } = this.options, count = [0, 0, 0, 0, 0];
    for (const one of this.members) {
      one.step(dt);
      if (one.hidden) continue;
      const far = one.position.distanceTo(camera.position);
      if (far > until) continue;
      // Just behind the camera they may still throw a shadow into the picture
      if (far > 14 && !frustum.intersectsSphere(ball.set(here.copy(one.position).setY(one.position.y + 0.9), 1.3))) continue;
      one.rows(rows);
      for (const level of far < 9 ? [Math.max(pickLod(far, switchAt), this.finest), 4] : [Math.max(pickLod(far, switchAt), this.finest)]) {
        const k = count[level]!++;
        this.place[level]!.setXYZW(k, one.position.x, one.position.y, one.position.z, one.heading);
        this.pose[level]!.setXYZW(k, rows.x, rows.y, rows.z, rows.w);
        this.tints[level]!.setXYZW(k, one.tint.r, one.tint.g, one.tint.b, one.tone);
        this.looks[level]!.setXYZW(k, one.hair?.r ?? -1, one.hair?.g ?? -1, one.hair?.b ?? -1, one.stout);
      }
    }
    [...this.levels, this.caster].forEach((mesh, i) => {
      (mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = count[i]!;
      mesh.visible = count[i]! > 0;
      if (mesh.visible) this.place[i]!.needsUpdate = this.pose[i]!.needsUpdate = this.tints[i]!.needsUpdate = this.looks[i]!.needsUpdate = true;
    });
  }
}
