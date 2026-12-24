import * as THREE from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { castsSharply, HERO_LAYER, SHADOW_ONLY_LAYER } from '../rendering/atmosphere';
import { inView, loadAsset, pickLod } from '../world/assets';
import { fur } from '../world/fur';
import { COATS } from '../world/wildlife';
import { plainFace, type Expression } from './expression';
import { humanEyeMaterial, lidShadeMaterial } from './eyes';
import { Face } from './face';
import { oneSkin, skinsOf } from './oneSkin';
import { personMaterial } from './skin';

/**
 * A rigged, animated character: Kael, the crag lynx or the crag ram.
 *
 *   const kael = await Figure.load('kael');       // undefined if the model is not there
 *   scene.add(kael.object);                        // metres, feet at the origin, facing +z
 *   kael.play('walk');                             // blends over from whatever was playing
 *   kael.socket('hand_R')?.add(torch);             // +y runs out of the thumb side of the fist, +z along the fingers
 *   kael.expression.mood = 'awed';                 // people only: also strength, speaking, line, look and blink
 *   kael.update(dt, camera);                       // every frame
 *
 * Clips play in place, so the game moves `object`. Feet do not slide if it moves at clips[name].speed metres per second;
 * for another pace pass { rate: pace / clips.walk.speed }. In Kael's ride clips the origin is the saddle's seat.
 */

export interface ClipFacts {
  seconds: number;
  /** Clips that do not loop hold their last pose. */
  loop: boolean;
  /** Metres per second at which the feet do not slide. */
  speed?: number;
  /** Seconds into the clip when it happens: the torch strikes, the hook leaves the hand, the feet leave the ground. */
  at?: number;
}

export interface PlayOptions {
  /** Seconds to blend over from the clip before. */
  fade?: number;
  /** Playback speed. Negative plays backwards, for example kneel to stand up again. */
  rate?: number;
}

/** Distances in metres where lower levels of detail take over. */
const LOD_AT = [4.6, 24] as const;
/** The same for people with a face, whose first level holds a third more than others. */
const PEOPLE_AT = [3.8, 24] as const;
/** Metres up to which the soft shadow under a person's lids is drawn. */
const LID_SHADES = 3;
/** What `playing` says while mix() is in charge. */
const MIXED = 'mix';

/**
 * three.js tells shaders with morph targets apart by the ids of their attributes, but attributes of compressed files are interleaved and have
 * none, so two faces would share one shader with the shapes of whichever came first. Plain attributes have ids. Once for each geometry.
 */
function ownShapes(geometry: THREE.BufferGeometry): void {
  for (const [kind, targets] of Object.entries(geometry.morphAttributes)) {
    geometry.morphAttributes[kind as 'position'] = targets.map((from) => {
      if (!(from as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) return from;
      const plain = new THREE.Float32BufferAttribute(new Float32Array(from.count * 3), 3);
      for (let i = 0; i < from.count; i++) plain.setXYZ(i, from.getX(i), from.getY(i), from.getZ(i));
      return plain;
    });
  }
}
const shadows = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
const SHADOW = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }); // collars are open and show their inside
/** One mesh, and so one draw, for the shadow of a body and its face, which are several each with several materials. */
function oneShadow(...levels: THREE.Object3D[]): THREE.SkinnedMesh {
  const parts = levels.flatMap(skinsOf), first = parts[0]!;
  const geometry = shadows.get(first.geometry) ?? oneSkin(parts, []);
  shadows.set(first.geometry, geometry);
  const mesh = new THREE.SkinnedMesh(geometry, SHADOW);
  mesh.bind(first.skeleton, first.bindMatrix);
  return mesh;
}
/** How many figures of each model there are. The strengths of the shapes belong to the shader too, so each needs its own. */
const copies = new Map<string, number>();

export class Figure {
  readonly object = new THREE.Group();
  /** Facts about every clip in the model, by name. */
  readonly clips: Readonly<Record<string, ClipFacts>>;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  /** What the face shows. Without a face in the model nothing happens. */
  readonly expression: Expression = plainFace();
  readonly face?: Face;
  private readonly levels: THREE.Object3D[];
  /** The parts of the two nearest levels that move with the face. */
  private readonly faces: (THREE.Object3D | undefined)[];
  private readonly lidShades: THREE.Object3D[] = [];
  /** The fur that goes with each of the finer levels, for animals. */
  private readonly hair: THREE.SkinnedMesh[] = [];
  /** A film camera is close to everybody, so that the sharp shadows are enough. */
  filmed = false;
  /** The finest level of detail to draw. */
  finest = 0;
  private current?: THREE.AnimationAction;
  private name = '';
  /** How much of the pose each clip that still shows gives, and how much it gave when the present blend began. */
  private readonly shares = new Map<THREE.AnimationAction, { now: number; from: number }>();
  private fading = { left: 0, long: 0 };
  /** Every bone as the clips alone have it. */
  private readonly clean = new Map<THREE.Object3D, THREE.Quaternion>();
  private readonly here = new THREE.Vector3();
  private readonly shade?: THREE.Object3D;
  private readonly dim?: THREE.Object3D;
  /** Casts into the landscape's shadow map. */
  private readonly stand?: THREE.Object3D;

  /** Load assets/processed/<name>.glb, or return undefined if there is no such file. */
  static async load(name: string): Promise<Figure | undefined> {
    let model: Promise<GLTF>;
    try {
      model = loadAsset(name);
    } catch {
      return undefined;
    }
    return new Figure(name, await model);
  }

  constructor(name: string, model: GLTF) {
    const body = clone(model.scene);
    this.object.name = name;
    this.object.add(body);
    this.object.updateMatrixWorld(true);
    const facts = body.getObjectByName(`${name}_rig`)?.userData.clips as string | undefined;
    this.clips = facts ? (JSON.parse(facts) as Record<string, ClipFacts>) : {};
    this.mixer = new THREE.AnimationMixer(body);
    for (const clip of model.animations) {
      const action = this.mixer.clipAction(clip);
      if (this.clips[clip.name]?.loop === false) action.setLoop(THREE.LoopOnce, 1).clampWhenFinished = true;
      this.actions.set(clip.name, action);
    }
    this.levels = [0, 1, 2].map((i) => body.getObjectByName(`${name}_LOD${i}`)).filter((o) => o !== undefined);
    body.getObjectByName(`${name}_CROWD`)?.removeFromParent(); // see src/world/herd.ts
    this.faces = [0, 1].map((i) => body.getObjectByName(`${name}_FACE${i}`));
    // The simplest level also stands in for the figure in the landscape's shadow map
    const stand = this.levels.at(-1)?.clone();
    stand?.traverse((node) => node.layers.set(SHADOW_ONLY_LAYER));
    if (stand) this.levels.at(-1)!.parent!.add(this.stand = stand);
    // The middle level casts the sharp shadow: nobody can count buttons in a shadow, and the finest would cost as much again
    const face = body.getObjectByName(`${name}_FACE1`);
    const shade = face ? oneShadow(this.levels[1]!, face) : this.levels[1]?.clone();
    shade?.traverse((node) => { node.layers.set(HERO_LAYER); node.castShadow = true; node.frustumCulled = false; });
    if (shade) this.levels[1]!.parent!.add(this.shade = shade);
    // Whoever nobody looks at makes do with the simplest one
    const simple = this.levels[2]?.clone();
    simple?.traverse((node) => { node.layers.set(HERO_LAYER); node.castShadow = true; node.frustumCulled = false; });
    if (simple) this.levels[2]!.parent!.add(this.dim = simple);
    body.traverse((node) => { if ((node as THREE.Bone).isBone) this.clean.set(node, node.quaternion.clone()); });
    const made = new Map<THREE.Material, THREE.Material>();
    const copy = this.faces[0] ? (copies.get(name) ?? 0) : 0;
    if (this.faces[0]) copies.set(name, copy + 1);
    this.face = Face.of(body, name, this.expression);
    // The skin of a face that is seen from close by has wrinkles, for which it carries a chart
    const lined = new Map<THREE.Material, THREE.Material>();
    body.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.frustumCulled = false; // its bounds do not follow the bones
      node.receiveShadow = true;
      node.castShadow = !node.layers.isEnabled(0) || !this.shade; // only the stand-ins cast
      if (node.layers.isEnabled(0) && !this.shade) node.layers.enable(HERO_LAYER);
      if (node.morphTargetInfluences) ownShapes(node.geometry);
      const source = node.material as THREE.MeshStandardMaterial;
      if (source.name.startsWith('face_')) {
        const shade = source.name === 'face_shade';
        if (!made.has(source)) made.set(source, shade ? lidShadeMaterial(source) : humanEyeMaterial(source));
        node.material = made.get(source)!;
        node.castShadow = false;
        node.receiveShadow = !shade;
        if (shade) this.lidShades.push(node);
        return;
      }
      if (source.userData.metres === undefined) return; // only people carry it
      const creases = node.geometry.attributes.uv1 && this.face?.creases, kept = creases ? lined : made;
      if (!kept.has(source)) kept.set(source, personMaterial(source, creases));
      node.material = kept.get(source)!;
    });
    const coat = COATS[name as keyof typeof COATS], plain = this.levels[1]?.getObjectByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh | undefined;
    if (coat && plain) this.levels.slice(0, 2).forEach((node, level) => { this.hair.push(fur(plain, coat, level ? 2 : 7)); node.parent!.add(this.hair[level]!); });
    if (copy) for (const material of [...made.values(), ...lined.values()]) {
      const key = material.customProgramCacheKey.bind(material);
      material.customProgramCacheKey = () => `${key()}|${name}${copy}`;
    }
    this.show(0);
  }

  /** Name of the clip that is playing. */
  get playing(): string {
    return this.name;
  }

  /** True once a clip that does not loop has reached its end. */
  get finished(): boolean {
    return !!this.current && this.current.loop === THREE.LoopOnce && this.current.paused;
  }

  /** Blend over to a clip. Calling it again with a looping clip that already plays only changes its rate; other clips start over. */
  play(name: string, { fade = 0.2, rate = 1 }: PlayOptions = {}): void {
    const next = this.actions.get(name);
    if (!next) throw new Error(`${this.object.name} has no clip called ${name}`);
    const same = next === this.current;
    if (same && next.loop !== THREE.LoopOnce) {
      next.setEffectiveTimeScale(rate);
      return;
    }
    if (this.name === MIXED) {
      this.mixer.stopAllAction();
      this.shares.clear();
    }
    const had = this.shares.get(next)?.now ?? 0;
    // A loop that has not faded away yet goes on from where it is. Starting over would make it jump
    if (had > 0 && next.loop !== THREE.LoopOnce) next.setEffectiveTimeScale(rate);
    else {
      next.reset().setEffectiveTimeScale(rate);
      if (rate < 0) next.time = next.getClip().duration;
      next.play();
    }
    // Whatever shows now, in whatever shares, gives way to it: a change of mind halfway must not be seen
    this.shares.set(next, { now: had, from: had });
    for (const share of this.shares.values()) share.from = share.now;
    this.fading = { left: this.shares.size > 1 ? fade : 0, long: fade };
    this.current = next;
    this.name = name;
    this.blend(0);
  }

  /** Shares always add up to one, or the bones would fall back towards the pose the model was made in. */
  private blend(dt: number): void {
    const { fading, shares, current } = this;
    if (this.name === MIXED || !shares.size) return;
    fading.left = Math.max(fading.left - dt, 0);
    const k = fading.left > 0 ? 1 - fading.left / fading.long : 1;
    for (const [action, share] of shares) {
      const goal = action === current ? 1 : 0;
      share.now = share.from + (goal - share.from) * k;
      action.setEffectiveWeight(share.now);
      if (goal || share.now > 0) continue;
      action.stop();
      shares.delete(action);
    }
  }

  /** Show several looping clips at once, each by its share, instead of one after another. Until the next play(). */
  mix(shares: Readonly<Record<string, number>>): void {
    if (this.name !== MIXED) {
      for (const action of this.shares.keys()) action.stop();
      this.shares.clear();
      this.current = undefined;
      this.name = MIXED;
    }
    for (const [name, share] of Object.entries(shares)) {
      const action = this.actions.get(name);
      if (!action) throw new Error(`${this.object.name} has no clip called ${name}`);
      if (!action.isRunning()) action.reset().play();
      action.setEffectiveWeight(share);
    }
  }

  /** Attachment point. Kael: hand_R, hand_L, back, belt. Animals: mouth. */
  socket(name: string): THREE.Object3D | undefined {
    return this.object.getObjectByName(`socket_${name}`);
  }

  update(dt: number, camera: THREE.Camera): void {
    this.step(dt);
    this.choose(camera);
  }

  /** The two halves of update(), for whoever changes the pose in between. */
  step(dt: number): void {
    this.blend(dt);
    // The mixer leaves a bone alone while its clip holds it still. What gaze, breath or wind turned since then has to go first, or it would add up
    for (const [bone, pose] of this.clean) bone.quaternion.copy(pose);
    this.mixer.update(dt);
    for (const [bone, pose] of this.clean) pose.copy(bone.quaternion);
    this.face?.update(dt);
  }

  /** Less than 1 for things that can do with a simpler model closer by. */
  detail = 1;

  choose(camera: THREE.Camera): void {
    const distance = this.object.getWorldPosition(this.here).distanceTo(camera.position);
    const seen = inView(camera, this.here, 2.6);
    if (this.face) this.face.distance = seen ? distance : Infinity; // a face that nobody sees need not move
    this.show(seen ? Math.max(this.finest, pickLod(distance / this.detail, this.face ? PEOPLE_AT : LOD_AT)) : Infinity);
    for (const node of this.lidShades) node.visible = distance < LID_SHADES;
    if (this.shade && !castsSharply(this.here, 1.5)) {
      this.shade.visible = false;
      if (this.dim) this.dim.visible = false;
    }
  }

  private show(level: number): void {
    const shown = level === Infinity ? -1 : Math.min(level, this.levels.length - 1);
    this.levels.forEach((node, i) => { node.visible = i === shown; });
    if (this.shade && this.dim) this.shade.visible = !(this.dim.visible = this.finest > 0);
    // Close to the camera the sharp map has their shadow already
    if (this.stand) this.stand.visible = this.finest === 0 && !this.filmed;
    this.hair.forEach((node, i) => { node.visible = i === shown; });
    this.faces.forEach((node, i) => { if (node) node.visible = i === shown; });
  }
}
