import * as THREE from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { castsSharply, HERO_LAYER, SHADOW_ONLY_LAYER } from '../rendering/atmosphere';
import { inView, loadAsset, pickLod } from '../world/assets';
import { fur } from '../world/fur';
import { COATS } from '../world/wildlife';
import { personMaterial } from './skin';

/**
 * A rigged, animated character: Kael, the crag lynx or the crag ram.
 *
 *   const kael = await Figure.load('kael');       // undefined if the model is not there
 *   scene.add(kael.object);                        // metres, feet at the origin, facing +z
 *   kael.play('walk');                             // blends over from whatever was playing
 *   kael.socket('hand_R')?.add(torch);             // +y runs out of the thumb side of the fist, +z along the fingers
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
/** What `playing` says while mix() is in charge. */
const MIXED = 'mix';

export class Figure {
  readonly object = new THREE.Group();
  /** Facts about every clip in the model, by name. */
  readonly clips: Readonly<Record<string, ClipFacts>>;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private readonly levels: THREE.Object3D[];
  /** The fur that goes with each of the finer levels, for animals. */
  private readonly hair: THREE.SkinnedMesh[] = [];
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
    // The simplest level also stands in for the figure in the landscape's shadow map
    const stand = this.levels.at(-1)?.clone();
    stand?.traverse((node) => node.layers.set(SHADOW_ONLY_LAYER));
    if (stand) this.levels.at(-1)!.parent!.add(stand);
    // The middle level casts the sharp shadow: nobody can count buttons in a shadow, and the finest would cost as much again
    const shade = this.levels[1]?.clone();
    shade?.traverse((node) => { node.layers.set(HERO_LAYER); node.castShadow = true; node.frustumCulled = false; });
    if (shade) this.levels[1]!.parent!.add(this.shade = shade);
    body.traverse((node) => { if ((node as THREE.Bone).isBone) this.clean.set(node, node.quaternion.clone()); });
    const made = new Map<THREE.Material, THREE.Material>();
    body.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.frustumCulled = false; // its bounds do not follow the bones
      node.receiveShadow = true;
      node.castShadow = !node.layers.isEnabled(0) || !this.shade; // only the stand-ins cast
      if (node.layers.isEnabled(0) && !this.shade) node.layers.enable(HERO_LAYER);
      const source = node.material as THREE.MeshStandardMaterial;
      if (source.userData.metres === undefined) return; // only people carry it
      if (!made.has(source)) made.set(source, personMaterial(source));
      node.material = made.get(source)!;
    });
    const coat = COATS[name as keyof typeof COATS], plain = this.levels[1]?.getObjectByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh | undefined;
    if (coat && plain) this.levels.slice(0, 2).forEach((node, level) => { this.hair.push(fur(plain, coat, level ? 2 : 7)); node.parent!.add(this.hair[level]!); });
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
  }

  /** Less than 1 for things that can do with a simpler model closer by. */
  detail = 1;

  choose(camera: THREE.Camera): void {
    const distance = this.object.getWorldPosition(this.here).distanceTo(camera.position);
    this.show(inView(camera, this.here, 2.6) ? Math.max(this.finest, pickLod(distance / this.detail, LOD_AT)) : Infinity);
    if (this.shade) this.shade.visible = castsSharply(this.here, 1.5);
  }

  private show(level: number): void {
    const shown = level === Infinity ? -1 : Math.min(level, this.levels.length - 1);
    this.levels.forEach((node, i) => { node.visible = i === shown; });
    this.hair.forEach((node, i) => { node.visible = i === shown; });
  }
}
