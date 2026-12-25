import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { castsSharply, HERO_LAYER, SHADOW_ONLY_LAYER } from '../rendering/atmosphere';
import { inView, loadAsset, pickLod } from '../world/assets';
import type { WorldPart } from '../world';
import type { Act } from './acts';
import { kindleHide, kindleWings, type Hearth } from './embers';
import { AMBER, EMBER, eyeMaterial, Gaze, type Iris } from './eye';
import { hideMaterial, membraneMaterial, type WingAir, type WingRest } from './hide';
import { flightPose, FlyingBody, type Build, type FlightMotion, type Mood, type Turns } from './flight';

export type Stage = 'stage_0_hatchling' | 'tier_1_scout' | 'tier_2_soarer' | 'tier_3_storm_apex';
interface StageShape { size: number; bones: Record<string, number> }

/** Where a view puts the dragon, measured from the camera in metres, so shots can be framed like their plates. */
export interface Placement {
  ahead: number;
  right: number;
  up: number;
  /** Degrees. Heading 0 flies away from the camera, 90 to the right of the screen, 180 towards the camera. */
  heading: number;
  pitch?: number;
  bank?: number;
  /** Fixed point in the wingbeat for still shots. */
  beat: number;
  effort: number;
  stage?: Stage;
}

/** Distances in metres where lower levels of detail take over. */
const LOD_AT = [22, 160] as const;
const BEATS_PER_SECOND = 0.62;
/** Height of the body's middle above its feet at tier 1: the point that the flight model moves and turns. */
const MIDDLE = 1.45;

/** Where the flight model has the dragon now. Angles in radians, as in physics/flightModel.ts. */
export interface FlightAttitude { x: number; y: number; z: number; heading: number; pitch: number; bank: number }

/** What sets one kind apart from Vael. */
interface Nature extends Build {
  /** Times the size of the model. */
  size: number;
  /** With an iris, its eyes are drawn, their slits narrow, and it blinks by itself. 'painted': they come from a picture, and whoever plays it says when to blink(). */
  eye?: Iris | 'painted';
  /** How far the upper lid turns to shut the eye, in degrees. The left one's sign: it depends on which way the lid was modelled. */
  lid?: number;
  /** What its hide is multiplied with. */
  tint?: THREE.Color;
  /** Its skin has holes, through which its other side shows. */
  torn?: boolean;
  /** Its wings have holes and torn edges. */
  ragged?: boolean;
  /** Fire shows through its hide. */
  hearth?: boolean;
}
/** The lids that maw.eye_parts() makes, in degrees. */
const LID = 86;
const VAEL: Nature = { size: 1, weight: 1, gape: 27 };
const NATURES: Record<string, Nature> = {
  vael: { ...VAEL, eye: AMBER, lid: LID },
  vael_hatchling: { ...VAEL, eye: 'painted', lid: 94 },
  cinder_blood: { size: 1, weight: 1, gape: 27, hang: 3.5, eye: AMBER, lid: LID, tint: new THREE.Color(0.92, 0.66, 0.47), torn: true },
  crimson_drake: { size: 1, weight: 1, gape: 33, hang: 3.5, eye: AMBER, lid: LID },
  ignis_maw: { size: 3.6, weight: 1.75, gape: 43, hang: 4, eye: EMBER, lid: LID, tint: new THREE.Color(0.79, 0.6, 0.51), torn: true, ragged: true, hearth: true },
};

const turn = new THREE.Quaternion();
const facing = new THREE.Quaternion();
const angles = new THREE.Euler();
const lift = new THREE.Vector3();

const LIDS = [['eyelid_L', 1], ['eyelid_R', -1]] as const;
const HINGE = new THREE.Vector3(0, 1, 0);
const closed = (wrist?: Turns[string]) => (wrist ? Math.min(Math.abs(wrist[1]) / 92, 1) : 0);

/** Files store positions packed into -1..1. The skeleton holds what unpacks them. */
function restOf(mesh: THREE.SkinnedMesh, rig: THREE.Object3D): WingRest {
  const bone = mesh.skeleton.bones[0]!, home = mesh.worldToLocal(rig.getWorldPosition(new THREE.Vector3()));
  const unpack = mesh.matrixWorld.clone().invert().multiply(bone.matrixWorld).multiply(mesh.skeleton.boneInverses[0]!).multiply(mesh.bindMatrix);
  const [scale, offset] = [new THREE.Vector3(), new THREE.Vector3()];
  unpack.decompose(offset, new THREE.Quaternion(), scale);
  return { scale, offset: offset.sub(home), wrist: mesh.worldToLocal(rig.getObjectByName('wing_wrist_L')!.getWorldPosition(new THREE.Vector3())).sub(home) };
}

export class Dragon implements WorldPart {
  readonly object = new THREE.Group();
  private readonly levels: THREE.Object3D[];
  private readonly bones = new Map<string, { bone: THREE.Object3D; rest: THREE.Quaternion; frame: THREE.Quaternion; back: THREE.Quaternion }>();
  private readonly stages: Record<Stage, StageShape>;
  private readonly storm: { value: number } = { value: 0 };
  /** What the wing skin feels: seconds, airspeed as a share of 30 m/s, and how far each wing is closed. */
  private readonly air: WingAir = { time: 0, speed: 0.6, foldLeft: 0, foldRight: 0 };
  private readonly tipMesh: THREE.SkinnedMesh;
  private readonly tips: { vertex: number; at: THREE.Vector3 }[];
  private placement?: Placement;
  private moving = false;
  private standing = false;
  private shade?: THREE.Object3D;
  private body?: FlyingBody;
  private readonly nature: Nature;
  /** Its eyes: set light, anger and droop. */
  readonly gaze: Gaze;
  /** The fire inside, for those who have one: set heat. */
  readonly hearth: Hearth = { heat: 0.25, time: 0 };
  /** Kept between flights, so it can be set before the first. */
  readonly mood: Mood = { tired: 0, calm: 0 };
  /** How grown the dragon on the ground was last drawn. */
  private age = -1;

  static async load(name: string): Promise<Dragon> {
    return new Dragon(name, (await loadAsset(name)).scene);
  }

  /** Several of a kind that share their shapes and pictures. They are not the hero, and cast plain shadows. */
  static async flock(name: string, count: number): Promise<Dragon[]> {
    const { scene } = await loadAsset(name);
    const models = Array.from({ length: count - 1 }, () => clone(scene) as THREE.Group);
    return [scene, ...models].map((model) => new Dragon(name, model, false));
  }

  /** How many times as large as Vael it is. */
  bulk: number;
  /** Its build in flight. */
  build: Stage = 'tier_1_scout';
  /** The finest level of detail to draw, for scenes with much else to draw. */
  finest = 0;
  /** While this runs out, the body slides from the pose it had into whatever it does now: from flight to the ground, or back. */
  private melt = { left: 0, long: 1 };
  private readonly was = new Map<string, THREE.Quaternion>();

  /** Slide from the present pose into the next one, whatever that will be, over some seconds. */
  ease(seconds: number): void {
    for (const [name, { bone }] of this.bones) this.was.set(name, (this.was.get(name) ?? new THREE.Quaternion()).copy(bone.quaternion));
    this.melt = { left: seconds, long: seconds };
  }

  /** How brightly the storm veins blaze: 0 not at all, 1 as an apex, more for a moment of glory. */
  get veins(): number { return this.storm.value; }
  set veins(value: number) { this.storm.value = value; }

  private constructor(readonly name: string, model: THREE.Group, hero = true) {
    const nature = this.nature = NATURES[name] ?? VAEL;
    this.bulk = nature.size;
    this.gaze = new Gaze(nature.weight);
    this.object.add(model);
    this.object.visible = false;
    model.updateMatrixWorld(true);
    const rig = model.getObjectByName(`${name}_rig`)!;
    this.stages = JSON.parse(rig.userData.stages as string) as Record<Stage, StageShape>;
    this.levels = [0, 1, 2].map((i) => model.getObjectByName(`${name}_LOD${i}`)!);
    // The simplest level also stands in for the dragon in the landscape's shadow map. One of a flock is a few pixels there, and does without
    if (hero) {
      const stand = this.levels[2]!.clone();
      stand.traverse((node) => node.layers.set(SHADOW_ONLY_LAYER));
      this.levels[2]!.parent!.add(stand);
    }
    if (hero) this.sharp();
    let widest: THREE.SkinnedMesh | undefined, span = 0;
    this.levels[2]!.traverse((node) => {
      if (!(node instanceof THREE.SkinnedMesh)) return;
      node.geometry.computeBoundingBox();
      if (node.geometry.boundingBox!.max.x > span) [widest, span] = [node, node.geometry.boundingBox!.max.x];
    });
    this.tipMesh = widest!;
    const at = widest!.geometry.attributes.position!;
    const furthest = (side: number) => {
      let best = 0;
      for (let i = 1; i < at.count; i++) if (at.getX(i) * side > at.getX(best) * side) best = i;
      return best;
    };
    this.tips = [1, -1].map((side) => ({ vertex: furthest(side), at: new THREE.Vector3() }));
    const made = new Map<THREE.Material, THREE.Material>();
    model.traverse((node) => {
      if ((node as THREE.Bone).isBone) {
        const frame = node.parent!.getWorldQuaternion(new THREE.Quaternion());
        this.bones.set(node.name, { bone: node, rest: node.quaternion.clone(), frame, back: frame.clone().invert() });
      }
      if (!(node instanceof THREE.SkinnedMesh)) return;
      node.frustumCulled = false; // its bounds do not follow the wings
      // Nobody would miss the shadow of an eye
      node.receiveShadow = true;
      node.castShadow = !node.layers.isEnabled(0) && !(node.material as THREE.Material).name.endsWith('_eye'); // only the stand-ins cast
      const source = node.material as THREE.MeshStandardMaterial;
      if (/_(membrane|skin)$/.test(source.name)) node.userData.rest = restOf(node, rig);
      const make = source.name.endsWith('_membrane') ? () => {
        const wing = membraneMaterial(source, this.storm, this.air);
        if (nature.torn) wing.side = THREE.DoubleSide;
        if (nature.ragged) wing.alphaTest = 0.5; // holes and torn edges are in the picture's alpha
        if (nature.hearth) kindleWings(wing as THREE.MeshStandardNodeMaterial, source, this.hearth);
        return wing;
      } : source.name.endsWith('_skin') ? () => {
        const hide = hideMaterial(source) as THREE.MeshPhysicalNodeMaterial;
        if (nature.tint) hide.colorNode = (hide.colorNode as THREE.Node<'vec3'>).mul(uniform(nature.tint) as unknown as THREE.Node<'vec3'>);
        if (nature.torn) hide.side = THREE.DoubleSide;
        if (nature.hearth) kindleHide(hide, source, this.hearth);
        return hide;
      } : nature.eye && source.name.endsWith('_eye') ? () => eyeMaterial(source, nature.eye === 'painted' ? undefined : { sight: this.gaze.sight, iris: nature.eye! as Iris }) : undefined;
      if (!make) return;
      if (!made.has(source)) made.set(source, make());
      node.material = made.get(source)!;
    });
  }

  /** The build it flies with from the next take-off on, or at once if it is in the air. */
  become(stage: Stage): void {
    this.build = stage;
    if (this.body) this.grow(stage);
  }

  /** Part of the way from one build to the next, in mid-flight. */
  change(from: Stage, to: Stage, share: number): void {
    const size = THREE.MathUtils.lerp(this.stages[from].size, this.stages[to].size, share) * this.bulk;
    this.between(from, to, share, size);
  }

  /** Cast a sharp shadow from now on, for a dragon that stands next to people. */
  sharp(): void {
    if (this.shade) return;
    // The middle level is fine enough for a shadow
    this.shade = this.levels[1]!.clone();
    this.shade.visible = true;
    const own: THREE.Object3D[] = [];
    this.levels[1]!.traverse((node) => own.push(node));
    this.shade.traverse((node) => {
      // A clone gets a copy of this made of plain numbers, which no material can read
      const { rest } = own.shift()!.userData;
      if (rest) node.userData.rest = rest;
      node.visible = !(node instanceof THREE.Mesh && (node.material as THREE.Material).name.endsWith('_eye'));
      node.castShadow = true;
      node.frustumCulled = false;
      node.layers.set(HERO_LAYER);
    });
    this.levels[1]!.parent!.add(this.shade);
  }

  /** Hand gear and effects their attachment point, for example 'socket_saddle'. */
  socket(name: string): THREE.Object3D | undefined {
    return this.object.getObjectByName(name);
  }

  /** Where the tips of the left and right wing are in the world, as last posed. The vectors are reused. */
  wingtips(): readonly THREE.Vector3[] {
    const mesh = this.tipMesh;
    this.object.updateMatrixWorld(true);
    return this.tips.map(({ vertex, at }) => mesh.localToWorld(mesh.getVertexPosition(vertex, at)));
  }

  /** Grow into a stage: proportions through bone scales, surface through the shape key of the same name. */
  grow(stage: Stage): void {
    const { size, bones } = this.stages[stage];
    this.object.scale.setScalar(size * this.bulk);
    for (const [name, { bone }] of this.bones) bone.scale.setScalar(bones[name] ?? 1);
    this.storm.value = stage === 'tier_3_storm_apex' ? 1 : 0;
    this.object.traverse((node) => {
      const { morphTargetDictionary: names, morphTargetInfluences: weights } = node as THREE.Mesh;
      if (names && weights) for (const [key, i] of Object.entries(names)) weights[i] = key === stage ? 1 : 0;
    });
  }

  /** Somewhere on the way from one stage to the next. share 0 is the first and 1 the second. size is the whole dragon's scale. */
  private between(from: Stage, to: Stage, share: number, size: number): void {
    const [a, b] = [this.stages[from].bones, this.stages[to].bones], mix = THREE.MathUtils.lerp;
    this.object.scale.setScalar(size);
    for (const [name, { bone }] of this.bones) bone.scale.setScalar(mix(a[name] ?? 1, b[name] ?? 1, share));
    this.object.traverse((node) => {
      const { morphTargetDictionary: names, morphTargetInfluences: weights } = node as THREE.Mesh;
      if (names && weights) for (const [key, i] of Object.entries(names)) weights[i] = key === from ? 1 - share : key === to ? share : 0;
    });
  }

  pose(turns: Turns): void {
    for (const [name, { bone, rest, frame, back }] of this.bones) {
      const degrees = turns[name];
      bone.quaternion.copy(rest);
      if (!degrees) continue;
      angles.set(THREE.MathUtils.degToRad(degrees[0]), THREE.MathUtils.degToRad(degrees[1]), THREE.MathUtils.degToRad(degrees[2]), 'YXZ');
      // Turn about the dragon's axes instead of the bone's own, which differ from bone to bone
      turn.setFromEuler(angles).premultiply(back).multiply(frame);
      bone.quaternion.premultiply(turn);
    }
    // A closed wing has its wrist turned by about 90 degrees
    [this.air.foldLeft, this.air.foldRight] = [closed(turns.wing_wrist_L), closed(turns.wing_wrist_R)];
    if (this.melt.left <= 0) return;
    const share = THREE.MathUtils.smootherstep(1 - this.melt.left / this.melt.long, 0, 1);
    for (const [name, { bone }] of this.bones) bone.quaternion.slerpQuaternions(this.was.get(name)!, turn.copy(bone.quaternion), share);
  }

  /** Close the eyes: 0 is open, 1 shut. Each lid turns about its own bone, which lies along the hinge. */
  blink(shut: number): void {
    for (const [name, sign] of LIDS) {
      const lid = this.bones.get(name);
      if (lid) lid.bone.quaternion.copy(lid.rest).multiply(turn.setFromAxisAngle(HINGE, sign * shut * THREE.MathUtils.degToRad(this.nature.lid ?? 0)));
    }
  }

  /** Move the lids and pupils, and stir the fire. */
  private live(time: number, dt: number): void {
    const { gaze, hearth, nature } = this;
    hearth.time = time;
    if (!nature.eye || nature.eye === 'painted') return;
    gaze.sight.burn = nature.hearth ? 0.12 + 0.88 * hearth.heat : 0;
    gaze.update(dt);
    this.blink(gaze.lids);
  }

  /** Put the dragon in front of the camera, or away if the view has none. */
  place(camera: THREE.Camera | undefined, placement: Placement | undefined, moving: boolean): void {
    this.placement = placement;
    this.body = undefined;
    this.standing = false;
    this.moving = moving;
    this.object.visible = !!placement;
    if (!placement || !camera) return;
    this.grow(placement.stage ?? 'tier_1_scout');
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const level = new THREE.Vector3(forward.x, 0, forward.z).normalize();
    const right = new THREE.Vector3().crossVectors(level, THREE.Object3D.DEFAULT_UP);
    this.object.position.copy(camera.position)
      .addScaledVector(forward, placement.ahead).addScaledVector(right, placement.right);
    this.object.position.y += placement.up;
    const heading = Math.atan2(level.x, level.z) - THREE.MathUtils.degToRad(placement.heading);
    this.object.rotation.set(
      THREE.MathUtils.degToRad(-(placement.pitch ?? 0)), heading, THREE.MathUtils.degToRad(placement.bank ?? 0), 'YXZ',
    );
  }

  /** Follow the flight model, from the first call until the next place(). dt is the time since the last call, spin a full roll on top of the bank. */
  fly(at: FlightAttitude, motion: FlightMotion, dt: number, spin = 0): void {
    if (!this.body) {
      this.place(undefined, undefined, true);
      this.object.visible = true;
      this.grow(this.build);
      this.body = new FlyingBody(this.nature);
    }
    this.melt.left -= dt;
    Object.assign(this.body.mood, this.mood);
    this.pose(this.body.update(motion, dt));
    this.live(motion.time, dt);
    const { lean } = this.body, { degToRad } = THREE.MathUtils;
    this.object.rotation.set(-at.pitch - degToRad(lean.x), at.heading + degToRad(lean.y), at.bank + spin + degToRad(lean.z), 'YXZ');
    lift.set(0, -MIDDLE * this.object.scale.y, 0).applyQuaternion(this.object.quaternion);
    this.object.position.set(at.x, at.y, at.z).add(lift);
    this.breathe(motion.beat, motion.effort * (1 - motion.tuck));
    this.air.time += dt;
    this.air.speed = Math.min(motion.speed / 30, 2);
  }

  /** Out of sight until the next fly() or stand(). */
  hide(): void {
    this.place(undefined, undefined, false);
  }

  /** Begin a move, such as an attack. Only while flying. */
  act(act: Act): void {
    this.body?.act(act);
  }

  /** How much slower than Vael it moves. */
  get weight(): number {
    return this.nature.weight;
  }

  /** The way that a bone looks in the world, where every bone of the resting dragon looks straight ahead. As last posed and with its matrices up to date. */
  ahead(name: string, out: THREE.Vector3): THREE.Vector3 {
    const { bone, rest, frame } = this.bones.get(name)!;
    bone.getWorldQuaternion(facing).multiply(turn.copy(frame).multiply(rest).invert());
    return out.set(0, 0, 1).applyQuaternion(facing);
  }

  /** Where a bone begins in the resting dragon, with the build it has now, in its own measure before `size`. */
  joint(name: string): THREE.Vector3 {
    const { bone } = this.bones.get(name)!, out = bone.position.clone();
    for (let up = bone.parent!; up !== this.object; up = up.parent!) out.multiply(up.scale).applyQuaternion(this.bones.get(up.name)?.rest ?? up.quaternion).add(up.position);
    return out;
  }

  /** Whether a move is under way. */
  get acting(): boolean {
    return !!this.body?.busy;
  }

  /** Be struck: push is the way the blow drives the body, about its own axes and 1 long. */
  hit(push: THREE.Vector3, strength: number): void {
    this.body?.hit(push.x, push.y, push.z, strength);
  }

  /** Put a dragon on the ground in a pose of its own, from the first call until the next place(). grown: 0 just hatched, 1 a scout, 2 a soarer. size: its scale, where a scout has 1. */
  stand(at: THREE.Vector3, heading: number, turns: Turns, grown: number, size: number, dt = 0, folded?: number): void {
    if (this.placement || this.body || !this.object.visible) {
      this.place(undefined, undefined, true);
      this.object.visible = this.standing = true;
      this.age = -1;
      this.storm.value = 0;
      this.levels.forEach((node, i) => { node.visible = i === this.finest; });
    }
    if (this.age !== grown) grown > 1 ? this.between('tier_1_scout', 'tier_2_soarer', grown - 1, size) : this.between('stage_0_hatchling', 'tier_1_scout', grown, size);
    this.melt.left -= dt;
    this.age = grown;
    this.object.position.copy(at);
    this.object.rotation.set(0, heading, 0, 'YXZ');
    this.pose(turns);
    if (folded !== undefined) this.air.foldLeft = this.air.foldRight = folded;
  }

  /** Show one level of detail while standing. */
  detail(level: number): void {
    this.levels.forEach((node, i) => { node.visible = i === Math.min(level, this.levels.length - 1); });
  }

  update(camera: THREE.Camera, time: number): void {
    if (this.body || this.standing) this.chooseLevel(camera);
    if (!this.placement) return;
    const beat = this.moving ? time * BEATS_PER_SECOND : this.placement.beat;
    this.pose(flightPose({ beat, effort: this.placement.effort, time }));
    this.live(time, 0);
    this.air.time = time;
    this.chooseLevel(camera);
  }

  /** The body answers the wings: thrown up by the downstroke, sinking and tipping its nose while they rise. */
  private breathe(beat: number, effort: number): void {
    const phase = (beat - Math.floor(beat)) * Math.PI * 2;
    const reach = this.nature.size;
    this.object.translateY(-Math.cos(phase - 0.9) * 0.24 * effort * reach);
    this.object.translateZ(Math.sin(phase - 0.4) * 0.1 * effort * reach);
    this.object.rotateX(Math.sin(phase - 0.6) * 0.035 * effort);
  }

  private chooseLevel(camera: THREE.Camera): void {
    const level = Math.max(this.finest, pickLod(camera.position.distanceTo(this.object.position) / this.object.scale.x / (this.finest ? 0.8 : 1), LOD_AT));
    const shown = inView(camera, this.object.position, 11 * this.object.scale.x);
    this.levels.forEach((node, i) => { node.visible = shown && i === level; });
    if (this.shade) this.shade.visible = castsSharply(this.object.position, 9 * this.object.scale.x);
  }
}
