import * as THREE from 'three/webgpu';
import { cameraPosition, dot, max, normalize, normalWorld, positionWorld, pow, texture, uniform, vec3 } from 'three/tsl';
import { HERO_LAYER, SHADOW_ONLY_LAYER } from '../rendering/atmosphere';
import { SUN } from '../rendering/sun';
import { loadAsset, pickLod } from '../world/assets';
import type { WorldPart } from '../world';
import { flightPose, FlyingBody, type FlightMotion, type Turns } from './flight';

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
const LOD_AT = [45, 160] as const;
const BEATS_PER_SECOND = 0.62;
/** Height of the body's middle above its feet at tier 1: the point that the flight model moves and turns. */
const MIDDLE = 1.45;

/** Where the flight model has the dragon now. Angles in radians, as in physics/flightModel.ts. */
export interface FlightAttitude { x: number; y: number; z: number; heading: number; pitch: number; bank: number }

const turn = new THREE.Quaternion();
const angles = new THREE.Euler();
const lift = new THREE.Vector3();

/** Light shines through thin wing skin. Blue holds the skin's thickness and red its veins: see dragon_skin.py. */
function membraneMaterial(source: THREE.MeshStandardMaterial, storm: { value: number }): THREE.Material {
  const material = new THREE.MeshStandardNodeMaterial({
    map: source.map, normalMap: source.normalMap, normalScale: source.normalScale, roughnessMap: source.roughnessMap, metalness: 0,
  });
  const data = texture(source.roughnessMap!);
  const toCamera = normalize(cameraPosition.sub(positionWorld));
  const behind = max(dot(normalWorld, SUN.direction).negate(), 0);
  const towardsSun = pow(max(dot(toCamera.negate(), SUN.direction), 0), 4);
  const through = behind.mul(0.55).add(towardsSun.mul(behind.add(0.15)).mul(0.9)).mul(data.b.oneMinus().pow(1.6));
  const skin = texture(source.map!).rgb.mul(vec3(1.35, 1.08, 0.82));
  const veins = vec3(0.13, 0.42, 0.9).mul(data.r).mul(uniform(0).onRenderUpdate(() => storm.value)).mul(4);
  material.emissiveNode = skin.mul(SUN.colour).mul(through).add(veins);
  return material;
}

export class Dragon implements WorldPart {
  readonly object = new THREE.Group();
  private readonly levels: THREE.Object3D[];
  private readonly bones = new Map<string, { bone: THREE.Object3D; rest: THREE.Quaternion; frame: THREE.Quaternion; back: THREE.Quaternion }>();
  private readonly stages: Record<Stage, StageShape>;
  private readonly storm = { value: 0 };
  private placement?: Placement;
  private moving = false;
  private body?: FlyingBody;

  static async load(name: string): Promise<Dragon> {
    return new Dragon(name, (await loadAsset(name)).scene);
  }

  private constructor(name: string, model: THREE.Group) {
    this.object.add(model);
    this.object.visible = false;
    model.updateMatrixWorld(true);
    const rig = model.getObjectByName(`${name}_rig`)!;
    this.stages = JSON.parse(rig.userData.stages as string) as Record<Stage, StageShape>;
    this.levels = [0, 1, 2].map((i) => model.getObjectByName(`${name}_LOD${i}`)!);
    // The simplest level also stands in for the dragon in the landscape's shadow map
    const stand = this.levels[2]!.clone();
    stand.traverse((node) => node.layers.set(SHADOW_ONLY_LAYER));
    this.levels[2]!.parent!.add(stand);
    const thin = new Map<THREE.Material, THREE.Material>();
    model.traverse((node) => {
      if ((node as THREE.Bone).isBone) {
        const frame = node.parent!.getWorldQuaternion(new THREE.Quaternion());
        this.bones.set(node.name, { bone: node, rest: node.quaternion.clone(), frame, back: frame.clone().invert() });
      }
      if (!(node instanceof THREE.SkinnedMesh)) return;
      node.frustumCulled = false; // its bounds do not follow the wings
      node.castShadow = node.receiveShadow = true;
      if (node.layers.isEnabled(0)) node.layers.enable(HERO_LAYER); // casts into the sharp shadow map
      const source = node.material as THREE.MeshStandardMaterial;
      if (!source.name.endsWith('_membrane')) return;
      if (!thin.has(source)) thin.set(source, membraneMaterial(source, this.storm));
      node.material = thin.get(source)!;
    });
  }

  /** Hand gear and effects their attachment point, for example 'socket_saddle'. */
  socket(name: string): THREE.Object3D | undefined {
    return this.object.getObjectByName(name);
  }

  /** Grow into a stage: proportions through bone scales, surface through the shape key of the same name. */
  grow(stage: Stage): void {
    const { size, bones } = this.stages[stage];
    this.object.scale.setScalar(size);
    for (const [name, { bone }] of this.bones) bone.scale.setScalar(bones[name] ?? 1);
    this.storm.value = stage === 'tier_3_storm_apex' ? 1 : 0;
    this.object.traverse((node) => {
      const { morphTargetDictionary: names, morphTargetInfluences: weights } = node as THREE.Mesh;
      if (names && weights) for (const [key, i] of Object.entries(names)) weights[i] = key === stage ? 1 : 0;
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
  }

  /** Put the dragon in front of the camera, or away if the view has none. */
  place(camera: THREE.Camera | undefined, placement: Placement | undefined, moving: boolean): void {
    this.placement = placement;
    this.body = undefined;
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

  /** Follow the flight model, from the first call until the next place(). dt is the time since the last call. */
  fly(at: FlightAttitude, motion: FlightMotion, dt: number): void {
    if (!this.body) {
      this.place(undefined, undefined, true);
      this.object.visible = true;
      this.grow('tier_1_scout');
      this.body = new FlyingBody();
    }
    this.object.rotation.set(-at.pitch, at.heading, at.bank, 'YXZ');
    lift.set(0, -MIDDLE * this.object.scale.y, 0).applyQuaternion(this.object.quaternion);
    this.object.position.set(at.x, at.y, at.z).add(lift);
    this.pose(this.body.update(motion, dt));
  }

  /** Put the dragon on the ground in a pose of its own, size times as large as the stage, from the first call until the next place(). */
  stand(stage: Stage, at: THREE.Vector3, heading: number, turns: Turns, size = 1): void {
    if (this.placement || this.body || !this.object.visible) {
      this.place(undefined, undefined, true);
      this.object.visible = true;
      this.grow(stage);
      this.levels.forEach((node, i) => { node.visible = i === 0; });
    }
    this.object.scale.setScalar(this.stages[stage].size * size);
    this.object.position.copy(at);
    this.object.rotation.set(0, heading, 0, 'YXZ');
    this.pose(turns);
  }

  update(camera: THREE.Camera, time: number): void {
    if (this.body) this.chooseLevel(camera);
    if (!this.placement) return;
    const beat = this.moving ? time * BEATS_PER_SECOND : this.placement.beat;
    this.pose(flightPose({ beat, effort: this.placement.effort, time }));
    this.chooseLevel(camera);
  }

  private chooseLevel(camera: THREE.Camera): void {
    const level = pickLod(camera.position.distanceTo(this.object.position) / this.object.scale.x, LOD_AT);
    this.levels.forEach((node, i) => { node.visible = i === level; });
  }
}
