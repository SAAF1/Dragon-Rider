import * as THREE from 'three/webgpu';
import type { Expression } from '../characters/expression';
import type { Figure } from '../characters/figure';

export type Act = 'idle' | 'walk' | 'run' | 'rise' | 'fall' | 'land' | 'glide' | 'hook' | 'swing' | 'kneel' | 'offer' | 'stagger' | 'ride';
export interface Showing { act: Act; /** Metres per second over the ground. */ pace: number; /** Holding the torch. */ armed: boolean; /** Counts up with every swing. */ swings: number; gaze?: THREE.Vector3 | undefined }

const eyes = new THREE.Vector3(), ahead = new THREE.Vector3(), inverse = new THREE.Matrix4(), aim = new THREE.Vector3(), turn = new THREE.Quaternion(), angles = new THREE.Euler();

/** A character from src/characters, told what they do instead of which clip to play. */
export class Person {
  private act = '';
  private time = 0;
  /** The bones that live() moves, as the clip has them. */
  private readonly posed = new Map<THREE.Object3D, THREE.Quaternion>();
  private yaw = 0;
  private nod = 0;
  private readonly bones: Partial<Record<'head' | 'neck' | 'spine_03' | 'spine_02' | 'clavicle_L' | 'clavicle_R', THREE.Object3D>> = {};

  constructor(private readonly figure: Figure) {
    for (const name of ['head', 'neck', 'spine_03', 'spine_02', 'clavicle_L', 'clavicle_R'] as const) {
      const bone = figure.object.getObjectByName(name);
      if (!bone) continue;
      this.bones[name] = bone;
      this.posed.set(bone, bone.quaternion.clone());
    }
  }

  /** Between the eyes, for close shots. */
  face(out: THREE.Vector3): THREE.Vector3 {
    const { head } = this.bones;
    if (!head) return this.object.getWorldPosition(out).setY(out.y + 1.6);
    head.updateWorldMatrix(true, false);
    return out.set(0, 0.08, 0.06).applyMatrix4(head.matrixWorld);
  }

  /** Breath in the chest, and a head that turns to what matters, on top of whichever clip plays. */
  private live(gaze: THREE.Vector3 | undefined, still: boolean, dt: number): void {
    const { bones, object } = this, { head, neck } = bones;
    this.time += dt;
    const t = this.time, breath = Math.sin(t * 1.9) + 0.25 * Math.sin(t * 3.8 + 0.6);
    if (still) {
      bones.spine_02?.rotateX(breath * 0.012);
      bones.spine_03?.rotateX(-breath * 0.022);
      bones.clavicle_L?.rotateZ(breath * 0.012);
      bones.clavicle_R?.rotateZ(-breath * 0.012);
    }
    if (!head || !neck) return;
    // Eyes wander a little even while they rest on something, and now and then they glance aside
    let yaw = 0.05 * Math.sin(t * 0.7) + 0.03 * Math.sin(t * 1.9 + 2), nod = 0.03 * Math.sin(t * 0.9 + 1);
    if (gaze) {
      object.updateWorldMatrix(true, true);
      const from = object.worldToLocal(head.getWorldPosition(eyes)), to = object.worldToLocal(aim.copy(gaze)).sub(from);
      const there = Math.atan2(to.x, to.z);
      // The clip may look somewhere already: only the difference is wanted
      const now = head.getWorldDirection(ahead).transformDirection(inverse.copy(object.matrixWorld).invert());
      if (Math.abs(there) < 2.2) {
        yaw += there - Math.atan2(now.x, now.z);
        nod += Math.asin(THREE.MathUtils.clamp(now.y, -1, 1)) - Math.atan2(to.y - 0.08, Math.hypot(to.x, to.z));
      }
    } else if (still) yaw += 0.42 * Math.sin(t * 0.31) * THREE.MathUtils.smoothstep(Math.sin(t * 0.53), 0.25, 0.7);
    const share = 1 - Math.exp(-5.5 * dt);
    this.yaw += (THREE.MathUtils.clamp(yaw, -1.15, 1.15) - this.yaw) * share;
    this.nod += (THREE.MathUtils.clamp(nod, -0.6, 0.5) - this.nod) * share;
    for (const [bone, part] of [[neck, 0.4], [head, 0.6]] as const) bone.quaternion.premultiply(turn.setFromEuler(angles.set(this.nod * part, this.yaw * part, 0, 'YXZ')));
  }

  /** The finest level of detail to draw. */
  set finest(level: number) {
    this.figure.finest = level;
  }

  set filmed(yes: boolean) {
    this.figure.filmed = yes;
  }

  get expression(): Expression {
    return this.figure.expression;
  }

  get object(): THREE.Object3D {
    return this.figure.object;
  }

  socket(name: string): THREE.Object3D {
    return this.figure.socket(name) ?? this.figure.object;
  }

  /** Level of detail, once the camera stands where the picture is taken from. */
  choose(camera: THREE.Camera): void {
    this.figure.choose(camera);
  }

  show({ act, pace, armed, swings, gaze }: Showing, dt: number): void {
    const { figure } = this;
    // Walking keeps its rate in step with the ground on every call; everything else starts once
    const id = act === 'swing' ? `swing${swings}` : act === 'idle' ? `idle${armed}` : act;
    if (act === 'walk' || act === 'run') figure.play(act, { fade: 0.18, rate: pace / figure.clips[act]!.speed! });
    else if (id !== this.act) {
      switch (act) {
        case 'idle': figure.play(armed ? 'torch_idle' : 'idle', { fade: this.act === 'kneel' ? 0.6 : 0.22 }); break;
        case 'rise': figure.play('jump', { fade: 0.08, rate: 1.9 }); break;
        case 'fall': figure.play('fall', { fade: 0.25 }); break;
        case 'land': figure.play('land', { fade: 0.06, rate: 1.4 }); break;
        case 'glide': figure.play('glide', { fade: 0.35 }); break;
        case 'hook': figure.play('hook_throw', { fade: 0.08, rate: 2.2 }); break;
        case 'swing': figure.play(swings % 2 ? 'torch_swing_right' : 'torch_swing_left', { fade: 0.06, rate: SWING_RATE }); break;
        // The arm goes back the way it came
        case 'kneel': if (this.act === 'offer') figure.play('kneel_offer', { fade: 0, rate: -1.4 }); else figure.play('kneel', { fade: 0.3 }); break;
        case 'offer': figure.play('kneel_offer', { fade: 0.15 }); break;
        case 'stagger': figure.play('stagger', { fade: 0.06, rate: 1.4 }); break;
        case 'ride': figure.play('ride', { fade: 0.3 }); break;
      }
    }
    this.act = id;
    // A clip that has come to rest no longer sets its bones, so what was added last time has to go first
    for (const [bone, pose] of this.posed) bone.quaternion.copy(pose);
    figure.step(dt);
    for (const [bone, pose] of this.posed) pose.copy(bone.quaternion);
    if (act === 'idle' || act === 'kneel' || act === 'offer' || act === 'walk') this.live(gaze, act !== 'walk', dt);
  }
}

/** The torch clips take 0.87 s and strike after 0.36 s: slow for a player. */
export const SWING_RATE = 1.8;
