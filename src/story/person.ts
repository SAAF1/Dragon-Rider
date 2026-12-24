import * as THREE from 'three/webgpu';
import type { Expression } from '../characters/expression';
import { Reach } from '../characters/actor';
import { Feet } from '../characters/feet';
import { LOOSE_UNTIL } from '../characters/rider';
import { HAIR, SCARF, Windblown } from '../characters/windblown';
import type { Collider } from '../physics/collider';
import type { Figure } from '../characters/figure';

export type Act = 'idle' | 'walk' | 'run' | 'rise' | 'fall' | 'land' | 'glide' | 'hook' | 'swing' | 'kneel' | 'offer' | 'toss' | 'throw' | 'touch' | 'stagger' | 'ride';
export interface Showing { act: Act; /** Metres per second over the ground. */ pace: number; /** Holding the torch. */ armed: boolean; /** Counts up with every swing. */ swings: number; gaze?: THREE.Vector3 | undefined; /** Says something, so the hands join in. */ talking?: boolean; /** Counts up with every nod. */ nods?: number; /** Where the right hand goes, in the world. */ reach?: THREE.Vector3 | undefined; /** Radians per second at which the body turns, to its left. */ turning?: number }

const eyes = new THREE.Vector3(), ahead = new THREE.Vector3(), inverse = new THREE.Matrix4(), aim = new THREE.Vector3(), turn = new THREE.Quaternion(), angles = new THREE.Euler();

/** A character from src/characters, told what they do instead of which clip to play. */
export class Person {
  private act = '';
  private nods = 0;
  private readonly arm: Reach | undefined;
  private time = 0;
  /** The bones that live() moves, as the clip has them. */
  private readonly posed = new Map<THREE.Object3D, THREE.Quaternion>();
  private yaw = 0;
  private nod = 0;
  /** How far Kael has breathed, and how much a run still shows in it, 0 to 1. */
  private breath = 0;
  private spent = 0;
  private readonly feet?: Feet;
  /** The scarf's end and the hair below the helmet. */
  private readonly wisps: Windblown[];
  /** Head, shoulders and what hangs on the back, which hair and scarf cannot enter. */
  private readonly solid = [new THREE.Sphere(undefined, 0.105), new THREE.Sphere(undefined, 0.15), new THREE.Sphere(undefined, 0.15)];
  private readonly bones: Partial<Record<'head' | 'neck' | 'spine_03' | 'spine_02' | 'clavicle_L' | 'clavicle_R', THREE.Object3D>> = {};

  constructor(private readonly figure: Figure, solids?: Collider) {
    if (figure.object.getObjectByName('hand_R')) this.arm = new Reach(figure.object, 'R');
    for (const name of ['head', 'neck', 'spine_03', 'spine_02', 'clavicle_L', 'clavicle_R'] as const) {
      const bone = figure.object.getObjectByName(name);
      if (!bone) continue;
      this.bones[name] = bone;
      this.posed.set(bone, bone.quaternion.clone());
    }
    const { head, neck } = this.bones, hips = figure.object.getObjectByName('hips');
    if (solids && hips) this.feet = new Feet(figure.object, hips, solids);
    this.wisps = solids && head && neck ? [new Windblown(figure.object, head, HAIR), new Windblown(figure.object, neck, { ...SCARF, length: 0.6 })] : [];
  }

  /** Between the eyes, for close shots. */
  face(out: THREE.Vector3): THREE.Vector3 {
    const { head } = this.bones;
    if (!head) return this.object.getWorldPosition(out).setY(out.y + 1.6);
    head.updateWorldMatrix(true, false);
    return out.set(0, 0.08, 0.06).applyMatrix4(head.matrixWorld);
  }

  /** Breath in the chest, and a head that turns to what matters, on top of whichever clip plays. */
  private live(gaze: THREE.Vector3 | undefined, still: boolean, dt: number, turning: number): void {
    const { bones, object } = this, { head, neck } = bones;
    this.time += dt;
    this.breath += dt * (1.9 + 2.3 * this.spent);
    const t = this.time, breath = (Math.sin(this.breath) + 0.25 * Math.sin(this.breath * 2 + 0.6)) * (1 + 1.6 * this.spent);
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
    // Whoever turns looks there first
    yaw += THREE.MathUtils.clamp(turning * 0.14, -0.6, 0.6);
    const share = 1 - Math.exp(-(5.5 + Math.abs(turning)) * dt);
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
    const near = this.object.getWorldPosition(eyes).distanceTo(camera.position) < LOOSE_UNTIL;
    for (const { object } of this.wisps) object.visible = near;
  }

  show({ act, pace, armed, swings, gaze, talking = false, nods = 0, reach, turning = 0 }: Showing, dt: number): void {
    const { figure } = this;
    const nod = nods !== this.nods && act === 'idle' && !armed && !talking;
    this.nods = nods;
    // Walking keeps its rate in step with the ground on every call; everything else starts once
    const id = act === 'swing' ? `swing${swings}` : act === 'idle' ? (armed || !talking ? `idle${armed}` : 'talk') : act;
    if (act === 'walk' || act === 'run') figure.play(act, { fade: 0.18, rate: pace / figure.clips[act]!.speed! });
    else if (nod) figure.play('nod', { fade: 0.2 });
    // After a nod, back to standing about
    else if (id === 'idlefalse' && figure.playing === 'nod' && figure.finished) figure.play('idle', { fade: 0.3 });
    else if (id !== this.act) {
      switch (act) {
        case 'idle': figure.play(armed ? 'torch_idle' : talking ? 'talk' : 'idle', { fade: ['kneel', 'touch'].includes(this.act) ? 0.6 : this.act === 'talk' || talking ? 0.4 : 0.22 }); break;
        case 'rise': figure.play('jump', { fade: 0.08, rate: 1.9 }); break;
        case 'fall': figure.play('fall', { fade: 0.25 }); break;
        case 'land': figure.play('land', { fade: 0.06, rate: 1.4 }); break;
        case 'glide': figure.play('glide', { fade: 0.35 }); break;
        case 'hook': figure.play('hook_throw', { fade: 0.08, rate: 2.2 }); break;
        case 'swing': figure.play(swings % 2 ? 'torch_swing_right' : 'torch_swing_left', { fade: 0.06, rate: SWING_RATE }); break;
        // The arm goes back the way it came
        case 'kneel': if (this.act === 'toss') break; if (this.act === 'offer') figure.play('kneel_offer', { fade: 0, rate: -1.4 }); else figure.play('kneel', { fade: 0.3 }); break;
        // Down on one knee first, for those who stand
        case 'offer': figure.play(this.act === 'kneel' ? 'kneel_offer' : 'kneel', { fade: this.act === 'kneel' ? 0.15 : 0.3 }); break;
        case 'toss': figure.play('kneel_throw', { fade: 0.1 }); break;
        case 'throw': figure.play('throw', { fade: 0.12, rate: THROW_RATE }); break;
        case 'touch': figure.play('touch', { fade: 0.4 }); break;
        case 'stagger': figure.play('stagger', { fade: 0.06, rate: 1.4 }); break;
        case 'ride': figure.play('ride', { fade: 0.3 }); break;
      }
    }
    else if (act === 'offer' && figure.playing === 'kneel' && figure.finished) figure.play('kneel_offer', { fade: 0.1 });
    this.act = id;
    // A clip that has come to rest no longer sets its bones, so what was added last time has to go first
    for (const [bone, pose] of this.posed) bone.quaternion.copy(pose);
    this.feet?.lift();
    figure.step(dt);
    this.spent += ((act === 'run' ? 1 : 0) - this.spent) * (1 - Math.exp(-dt / (act === 'run' ? 5 : 9)));
    for (const [bone, pose] of this.posed) pose.copy(bone.quaternion);
    if (act === 'idle' || act === 'kneel' || act === 'offer' || act === 'touch' || act === 'walk' || act === 'run') this.live(gaze, act !== 'walk' && act !== 'run', dt, turning);
    if (this.arm) {
      this.arm.to = reach;
      this.arm.update(dt);
    }
  }

  /** Once the body has its place: feet on the real ground, and wind in scarf and hair. air: metres per second at which it moves past the body. */
  settle(act: Act, air: THREE.Vector3, dt: number): void {
    this.feet?.update(dt, STANDING.includes(act));
    if (!this.wisps[0]?.object.visible || dt <= 0) return;
    const { solid, bones } = this;
    bones.head!.getWorldPosition(solid[0]!.center).y += 0.09;
    bones.spine_03!.getWorldPosition(solid[1]!.center);
    this.socket('back').getWorldPosition(solid[2]!.center);
    for (const part of this.wisps) part.update(dt, air, solid);
  }
}

/** Clips that stand on both feet. */
const STANDING: readonly Act[] = ['idle', 'walk', 'run', 'land', 'swing', 'stagger', 'throw', 'touch'];

/** The clip lets go after 0.70 s. */
const THROW_RATE = 1.5;
/** Seconds until the hand lets go, standing and kneeling. */
export const LETS_GO = { throw: 0.7 / THROW_RATE, toss: 0.42 };
/** The torch clips take 0.87 s and strike after 0.36 s: slow for a player. */
export const SWING_RATE = 1.8;
