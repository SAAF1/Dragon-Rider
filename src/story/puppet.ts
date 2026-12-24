import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HERO_LAYER } from '../rendering/atmosphere';

/** Bone turns in degrees: x tips forwards, y turns to the left, z tips to the right. */
export type Bends = Partial<Record<string, readonly [x: number, y: number, z: number]>>;

/** Joints with their place relative to the parent joint, in metres. Parents come first. */
export type Skeleton = readonly (readonly [name: string, parent: string | null, at: readonly [number, number, number]])[];
export interface Part { bone: string; shape: THREE.BufferGeometry; colour: number; at?: readonly [number, number, number]; turn?: readonly [number, number, number] }

/** A jointed figure from simple shapes, drawn in one call. It stands in until a finished model arrives. */
export class Puppet extends THREE.Group {
  readonly bones = new Map<string, THREE.Bone>();
  private readonly rests = new Map<string, THREE.Vector3>();
  private readonly turns = new Map<string, THREE.Vector3>();

  constructor(skeleton: Skeleton, parts: readonly Part[]) {
    super();
    const list: THREE.Bone[] = [];
    const places: THREE.Vector3[] = [];
    for (const [name, parent, at] of skeleton) {
      const bone = new THREE.Bone();
      bone.name = name;
      bone.position.set(...at);
      const above = parent === null ? undefined : this.bones.get(parent)!;
      (above ?? this).add(bone);
      places.push(new THREE.Vector3(...at).add(above ? places[list.indexOf(above)]! : new THREE.Vector3()));
      list.push(bone);
      this.bones.set(name, bone);
      this.rests.set(name, bone.position.clone());
      this.turns.set(name, new THREE.Vector3());
    }
    const helper = new THREE.Object3D();
    const pieces = parts.map(({ bone, shape, colour, at = [0, 0, 0], turn = [0, 0, 0] }) => {
      const i = list.indexOf(this.bones.get(bone)!);
      helper.position.set(...at).add(places[i]!);
      helper.rotation.set(...(turn.map((d) => THREE.MathUtils.degToRad(d)) as [number, number, number]));
      helper.updateMatrix();
      const piece = (shape.index ? shape.toNonIndexed() : shape.clone()).applyMatrix4(helper.matrix);
      const n = piece.attributes.position!.count;
      const paint = new THREE.Color(colour);
      piece.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [paint.r, paint.g, paint.b]).flat(), 3));
      piece.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Array.from({ length: n }, () => [i, 0, 0, 0]).flat(), 4));
      piece.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [1, 0, 0, 0]).flat(), 4));
      return piece;
    });
    const mesh = new THREE.SkinnedMesh(mergeGeometries(pieces), new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 }));
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.layers.enable(HERO_LAYER);
    this.add(mesh);
    this.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(list));
  }

  /** Ease every joint towards a pose. Joints it does not mention return to rest. drop lowers the first bone. */
  bend(pose: Bends, dt: number, rate = 14, drop = 0): void {
    const share = 1 - Math.exp(-rate * dt);
    let first = true;
    for (const [name, bone] of this.bones) {
      const [x, y, z] = pose[name] ?? [0, 0, 0];
      const turn = this.turns.get(name)!;
      turn.x += (x - turn.x) * share; turn.y += (y - turn.y) * share; turn.z += (z - turn.z) * share;
      bone.rotation.set(turn.x * THREE.MathUtils.DEG2RAD, turn.y * THREE.MathUtils.DEG2RAD, turn.z * THREE.MathUtils.DEG2RAD, 'YXZ');
      if (first) bone.position.y += (this.rests.get(name)!.y - drop - bone.position.y) * share;
      first = false;
    }
  }
}

const HUMAN: Skeleton = [
  ['hips', null, [0, 0.92, 0]], ['chest', 'hips', [0, 0.2, 0]], ['head', 'chest', [0, 0.33, 0.01]],
  ['arm_L', 'chest', [0.2, 0.26, 0]], ['fore_L', 'arm_L', [0, -0.27, 0]], ['arm_R', 'chest', [-0.2, 0.26, 0]], ['fore_R', 'arm_R', [0, -0.27, 0]],
  ['leg_L', 'hips', [0.1, -0.03, 0]], ['shin_L', 'leg_L', [0, -0.42, 0]], ['leg_R', 'hips', [-0.1, -0.03, 0]], ['shin_R', 'leg_R', [0, -0.42, 0]],
];

export interface Outfit { jacket: number; trousers: number; boots: number; skin: number; cap: number; strap: number; goggles: boolean }
export const KAEL_OUTFIT: Outfit = { jacket: 0x5a3a24, trousers: 0x3f372c, boots: 0x2a1c13, skin: 0xb98a6a, cap: 0x3c2616, strap: 0xb08a4a, goggles: true };
export const VILLAGER_OUTFIT: Outfit = { jacket: 0x56604f, trousers: 0x3a332c, boots: 0x2b221b, skin: 0xb48f74, cap: 0x7b6f5c, strap: 0x4a3524, goggles: false };

/** A person 1.7 m tall, looking towards +z. */
export function human(o: Outfit): Puppet {
  const rod = (r: number, l: number) => new THREE.CapsuleGeometry(r, l, 4, 10);
  const parts: Part[] = [
    { bone: 'hips', shape: rod(0.135, 0.09), colour: o.trousers, at: [0, 0.02, 0] },
    { bone: 'hips', shape: new THREE.CylinderGeometry(0.155, 0.16, 0.06, 14), colour: o.strap, at: [0, 0.12, 0] },
    { bone: 'chest', shape: new THREE.CapsuleGeometry(0.165, 0.2, 5, 14).scale(1.08, 1, 0.78), colour: o.jacket, at: [0, 0.12, 0] },
    { bone: 'chest', shape: new THREE.TorusGeometry(0.1, 0.035, 6, 14), colour: o.cap, at: [0, 0.3, 0], turn: [90, 0, 0] },
    { bone: 'head', shape: new THREE.SphereGeometry(0.108, 16, 12).scale(0.92, 1.14, 1), colour: o.skin, at: [0, 0.1, 0] },
    { bone: 'head', shape: new THREE.SphereGeometry(0.122, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52).scale(0.95, 1.1, 1.02), colour: o.cap, at: [0, 0.115, -0.012] },
    { bone: 'head', shape: new THREE.SphereGeometry(0.104, 14, 10).scale(1, 1.15, 0.8), colour: o.cap, at: [0, 0.075, -0.042] },
    { bone: 'head', shape: rod(0.03, 0.05), colour: o.cap, at: [0.1, 0.07, -0.02] }, { bone: 'head', shape: rod(0.03, 0.05), colour: o.cap, at: [-0.1, 0.07, -0.02] },
  ];
  if (o.goggles) for (const s of [1, -1]) parts.push({ bone: 'head', shape: new THREE.TorusGeometry(0.033, 0.012, 6, 12), colour: o.strap, at: [s * 0.045, 0.185, 0.092], turn: [-25, s * 18, 0] });
  if (o.goggles) for (const s of [1, -1]) parts.push({ bone: 'chest', shape: new THREE.BoxGeometry(0.035, 0.4, 0.29), colour: o.strap, at: [s * 0.09, 0.12, 0], turn: [0, 0, s * 8] });
  for (const [side, s] of [['_L', 1], ['_R', -1]] as const) {
    parts.push(
      { bone: `arm${side}`, shape: rod(0.056, 0.2), colour: o.jacket, at: [s * 0.01, -0.13, 0] },
      { bone: `fore${side}`, shape: rod(0.045, 0.17), colour: o.jacket, at: [0, -0.11, 0] },
      { bone: `fore${side}`, shape: new THREE.SphereGeometry(0.05, 10, 8), colour: o.boots, at: [0, -0.26, 0] },
      { bone: `leg${side}`, shape: rod(0.084, 0.36), colour: o.trousers, at: [0, -0.19, 0] },
      { bone: `shin${side}`, shape: rod(0.068, 0.34), colour: o.boots, at: [0, -0.2, 0] },
      { bone: `shin${side}`, shape: new THREE.BoxGeometry(0.1, 0.08, 0.26), colour: o.boots, at: [0, -0.43, 0.05] },
    );
  }
  return new Puppet(HUMAN, parts);
}

export type Act = 'idle' | 'walk' | 'run' | 'air' | 'glide' | 'hook' | 'swing' | 'kneel' | 'offer' | 'stagger';
/** progress: metres covered for walk and run, 0..1 through a swing, otherwise seconds. */
export interface Showing { act: Act; progress: number; time: number; armed: boolean }

/** What a person's joints do in each act. */
export function humanPose({ act, progress, time, armed }: Showing): { bends: Bends; drop: number; rate: number } {
  const breath = Math.sin(time * 1.7);
  const torch: Bends = armed ? { arm_R: [-52, 0, -14], fore_R: [-48, 0, 0] } : {};
  switch (act) {
    case 'walk': case 'run': {
      const run = act === 'run';
      const a = (progress / (run ? 2.6 : 1.5)) * Math.PI * 2;
      const s = Math.sin(a), stride = run ? 48 : 27, arm = run ? 46 : 22;
      const knee = (shift: number) => (run ? 22 : 6) + (run ? 70 : 38) * Math.max(0, Math.cos(a + shift)) ** 1.4;
      return {
        bends: {
          hips: [run ? 11 : 3, s * 5, 0], chest: [run ? 6 : 1, -s * 11, 0], head: [run ? -12 : -2, s * 5, 0],
          leg_L: [-s * stride - (run ? 9 : 3), 0, 0], leg_R: [s * stride - (run ? 9 : 3), 0, 0], shin_L: [knee(0), 0, 0], shin_R: [knee(Math.PI), 0, 0],
          arm_L: [s * arm, 0, 9], fore_L: [run ? -78 : -20, 0, 0], arm_R: [-s * arm, 0, -9], fore_R: [run ? -78 : -20, 0, 0], ...torch,
        }, drop: (run ? 0.05 : 0.02) + Math.abs(s) * (run ? 0.05 : 0.025), rate: 30,
      };
    }
    case 'air':
      return { bends: { hips: [10, 0, 0], arm_L: [-30, 0, 62], arm_R: [-30, 0, -62], fore_L: [-30, 0, 0], fore_R: [-30, 0, 0], leg_L: [-42, 0, 0], shin_L: [58, 0, 0], leg_R: [6, 0, 0], shin_R: [38, 0, 0], ...torch }, drop: 0, rate: 12 };
    case 'glide':
      return { bends: { hips: [70, 0, 0], chest: [4, 0, 0], head: [-52, 0, 0], arm_L: [-105, 0, 14], arm_R: [-105, 0, -14], fore_L: [-34, 0, 0], fore_R: [-34, 0, 0], leg_L: [10 + breath * 3, 0, 3], leg_R: [10 - breath * 3, 0, -3], shin_L: [16, 0, 0], shin_R: [20, 0, 0] }, drop: 0, rate: 8 };
    case 'hook':
      return { bends: { hips: [14, 0, 0], head: [-10, 0, 0], arm_L: [-158, 0, -6], arm_R: [-158, 0, 6], leg_L: [-55, 0, 0], shin_L: [70, 0, 0], leg_R: [-20, 0, 0], shin_R: [55, 0, 0] }, drop: 0, rate: 16 };
    case 'swing': {
      // Wind up over the left shoulder, then sweep across to the right
      const sweep = progress < 0.25 ? 75 * (progress / 0.25) : 75 - 165 * Math.min((progress - 0.25) / 0.4, 1);
      return { bends: { hips: [8, sweep * 0.25, 0], chest: [10, sweep * 0.5, 0], head: [-8, -sweep * 0.5, 0], arm_R: [-86, sweep * 0.8, 0], fore_R: [-14, 0, 0], arm_L: [-35, 0, 34], fore_L: [-60, 0, 0], leg_L: [-28, 0, 3], shin_L: [30, 0, 0], leg_R: [20, 0, -3], shin_R: [16, 0, 0] }, drop: 0.07, rate: 32 };
    }
    case 'kneel': case 'offer': {
      const reach = act === 'offer';
      return { bends: { hips: [reach ? 20 : 10, 0, 0], chest: [12, 0, 0], head: [16, 0, 0], leg_L: [-98, 0, 4], shin_L: [100, 0, 0], leg_R: [-12, 0, 0], shin_R: [104, 0, 0], arm_L: [reach ? -30 : -38, 0, 4], fore_L: [-52, 0, 0], arm_R: [reach ? -74 : -34, 0, 0], fore_R: [reach ? -8 : -48, 0, 0] }, drop: 0.42, rate: 6 };
    }
    case 'stagger':
      return { bends: { hips: [-24, 0, 0], chest: [-14, 0, 0], head: [18, 0, 0], arm_L: [-60, 0, 58], arm_R: [-60, 0, -58], leg_L: [-34, 0, 0], shin_L: [26, 0, 0], leg_R: [12, 0, 0] }, drop: 0.12, rate: 20 };
    default:
      return { bends: { chest: [2 + breath, 0, 0], head: [-1, Math.sin(time * 0.4) * 8, 0], arm_L: [2, 0, 7 + breath], arm_R: [2, 0, -7 - breath], fore_L: [-10, 0, 0], fore_R: [-10, 0, 0], leg_L: [-2, 0, 3], leg_R: [2, 0, -3], ...torch }, drop: 0, rate: 9 };
  }
}
