import * as THREE from 'three/webgpu';
import { Spring } from '../dragon/spring';
import { wrap } from '../physics/flightModel';
import type { Figure } from './figure';
import { Acting } from './acting';

const { clamp, degToRad, radToDeg } = THREE.MathUtils;
const [a, b, c, goal, axis, away] = Array.from({ length: 6 }, () => new THREE.Vector3());
const [turn, parent, back] = Array.from({ length: 3 }, () => new THREE.Quaternion());
const angles = new THREE.Euler();

/** Turn a bone about the axes of the whole body, on top of what its clip does: x bows, y turns to its left, z leans over to its right. Degrees. */
export function bend(body: THREE.Object3D, bone: THREE.Object3D, x: number, y: number, z: number): void {
  turn.setFromEuler(angles.set(degToRad(x), degToRad(y), degToRad(z), 'YXZ'));
  body.getWorldQuaternion(parent).invert().multiply(bone.parent!.getWorldQuaternion(back));
  bone.quaternion.premultiply(back.copy(parent).invert().multiply(turn).multiply(parent));
  bone.updateMatrixWorld(true);
}

/** Head, neck and chest that follow something with the eyes. People and riders alike. */
export class Gaze {
  /** What to look at, in the world. */
  at?: THREE.Vector3 | undefined;
  private readonly side = new Spring(7, 0.95);
  private readonly up = new Spring(7, 0.95);
  private readonly bones: THREE.Object3D[];
  private glance = 0;

  constructor(private readonly body: THREE.Object3D, readonly eyes = 1.6) {
    this.bones = ['spine_03', 'neck', 'head'].map((name) => body.getObjectByName(name)!);
  }

  /** Degrees that the head would have to turn, left positive. */
  off(heading: number): number {
    if (!this.at) return 0;
    this.body.getWorldPosition(a);
    return radToDeg(wrap(Math.atan2(this.at.x - a.x, this.at.z - a.z) - heading));
  }

  /** After the clip has set the pose. */
  update(heading: number, dt: number, time: number): void {
    const head = this.bones[2]!;
    let side = 0, up = 0;
    if (this.at) {
      head.getWorldPosition(a);
      const x = this.at.x - a.x, y = this.at.y - a.y, z = this.at.z - a.z;
      side = clamp(radToDeg(wrap(Math.atan2(x, z) - heading)), -72, 72);
      up = clamp(radToDeg(Math.atan2(y, Math.max(Math.hypot(x, z), 0.4))), -32, 40);
      // Nobody stares: the eyes slip off for a moment now and then
      this.glance += dt;
      if (Math.sin(time * 0.9 + this.eyes * 77) > 0.94) side += 9;
    }
    side = this.side.toward(side, dt);
    up = this.up.toward(up, dt);
    [0.16, 0.34, 0.5].forEach((share, i) => bend(this.body, this.bones[i]!, -up * share, side * share, i === 2 ? -side * 0.06 : 0));
  }
}

/** An arm that goes to a place in the world and rests there: a palm held out, a hand on a neck, a finger that points. */
export class Reach {
  /** Where the hand should be. The arm goes there and comes back when this is taken away. */
  to?: THREE.Vector3 | undefined;
  private readonly held = new THREE.Vector3();
  private share = 0;
  private readonly bones: THREE.Object3D[];

  constructor(private readonly body: THREE.Object3D, side: 'L' | 'R') {
    this.bones = [`upper_arm_${side}`, `forearm_${side}`, `hand_${side}`].map((name) => body.getObjectByName(name)!);
  }

  private swing(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3): void {
    turn.setFromUnitVectors(from.normalize(), to.normalize());
    bone.parent!.getWorldQuaternion(parent);
    back.copy(parent).invert();
    bone.quaternion.premultiply(back.multiply(turn).multiply(parent));
    bone.updateMatrixWorld(true);
  }

  update(dt: number): void {
    const [upper, lower, hand] = this.bones as [THREE.Object3D, THREE.Object3D, THREE.Object3D];
    this.share += ((this.to ? 1 : 0) - this.share) * (1 - Math.exp(-3.4 * dt));
    if (this.to) this.held.lerp(this.to, this.share < 0.05 ? 1 : 1 - Math.exp(-7 * dt));
    if (this.share < 0.01) return;
    upper.getWorldPosition(a); lower.getWorldPosition(b); hand.getWorldPosition(c);
    goal.copy(c).lerp(this.held, THREE.MathUtils.smoothstep(this.share, 0, 1));
    const l1 = a.distanceTo(b), l2 = b.distanceTo(c), far = clamp(a.distanceTo(goal), Math.abs(l1 - l2) * 1.05, (l1 + l2) * 0.985);
    const now = away.copy(a).sub(b).angleTo(axis.copy(c).sub(b)), wanted = Math.acos(clamp((l1 * l1 + l2 * l2 - far * far) / (2 * l1 * l2), -1, 1));
    // The elbow bends the way that it already does, or else down and out
    axis.copy(b).sub(a).cross(away.copy(c).sub(b));
    if (axis.lengthSq() < 1e-5) axis.set(1, 0, 0).applyQuaternion(this.body.getWorldQuaternion(turn));
    axis.normalize();
    this.swing(lower, away.copy(c).sub(b).clone(), c.clone().sub(b).applyAxisAngle(axis, now - wanted));
    hand.getWorldPosition(c);
    this.swing(upper, c.clone().sub(a), goal.clone().sub(a));
  }
}

/** Someone with a part in a scene: stands or walks, looks at whom they listen to, and speaks with their hands. */
export class Actor {
  readonly at = new THREE.Vector3();
  heading = 0;
  readonly gaze: Gaze;
  readonly right: Reach;
  readonly left: Reach;
  /** Mood, gestures and the small movements of speaking and listening. */
  readonly acting: Acting;
  /** Where to walk, and the heading to end with. */
  goal?: { to: THREE.Vector3; facing?: number; run?: boolean } | undefined;
  /** The clip for standing about, such as idle or listen. */
  rest = 'idle';
  speaking = false;
  private pace = 0;
  private shown = '';
  private once = 0;

  constructor(readonly figure: Figure, private readonly floor: (at: THREE.Vector3) => number = (p) => p.y) {
    this.gaze = new Gaze(figure.object, 1.5 + Math.random() * 0.2);
    this.right = new Reach(figure.object, 'R');
    this.left = new Reach(figure.object, 'L');
    this.acting = new Acting(figure.object, figure.expression, this.gaze, this.right, this.left);
    figure.object.visible = false;
  }

  put(at: THREE.Vector3, heading: number, rest = 'idle'): void {
    this.at.copy(at);
    this.heading = heading;
    this.rest = rest;
    this.goal = this.gaze.at = this.right.to = this.left.to = undefined;
    this.pace = this.once = 0;
    this.shown = '';
    this.speaking = false;
    this.acting.rest();
    this.figure.object.visible = true;
    this.figure.object.position.copy(at);
    this.figure.object.rotation.set(0, heading, 0);
    this.figure.object.updateMatrixWorld(true);
  }

  hide(): void {
    this.figure.object.visible = false;
  }

  /** The middle of the face. */
  get face(): THREE.Vector3 {
    return this.figure.object.getObjectByName('head')!.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(Math.sin(this.heading) * 0.08, 0.09, Math.cos(this.heading) * 0.08));
  }

  /** Play a clip through once, such as wave. */
  gesture(clip: string): void {
    this.figure.play(clip, { fade: 0.25 });
    this.shown = clip;
    this.once = this.figure.clips[clip]!.seconds;
  }

  update(dt: number, time: number): void {
    const { figure, at, goal: way } = this;
    if (!figure.object.visible) return;
    this.once -= dt;
    let wanted = 0, face: number | undefined;
    if (way) {
      const dx = way.to.x - at.x, dz = way.to.z - at.z, left = Math.hypot(dx, dz), speed = figure.clips[way.run ? 'run' : 'walk']!.speed!;
      if (left < 0.06) {
        face = way.facing;
        if (face === undefined || Math.abs(wrap(face - this.heading)) < 0.05) this.goal = undefined;
      } else {
        face = Math.atan2(dx, dz);
        // Slow down before the end, and while turning
        wanted = speed * Math.min(1, left / 0.7 + 0.15) * Math.max(0.15, Math.cos(wrap(face - this.heading)));
      }
      this.pace += (wanted - this.pace) * (1 - Math.exp(-6 * dt));
      const step = Math.min(this.pace * dt, left);
      if (left > 1e-3) { at.x += (dx / left) * step; at.z += (dz / left) * step; }
    } else {
      this.pace += -this.pace * (1 - Math.exp(-8 * dt));
      // The feet follow when the neck cannot
      const off = this.gaze.off(this.heading);
      if (Math.abs(off) > 58) face = this.heading + degToRad(off);
    }
    const turning = face === undefined ? 0 : wrap(face - this.heading);
    this.heading += clamp(turning * (1 - Math.exp(-4.5 * dt)), -2.6 * dt, 2.6 * dt);
    at.y += (this.floor(at) - at.y) * (1 - Math.exp(-14 * dt));

    const walking = this.pace > 0.18 || Math.abs(turning) > 0.35, run = way?.run && this.pace > 2;
    if (walking) {
      const clip = run ? 'run' : 'walk';
      figure.play(clip, { fade: 0.25, rate: Math.max(this.pace, 0.55) / figure.clips[clip]!.speed! });
      this.shown = clip;
    } else if (this.once <= 0) {
      const clip = this.speaking ? 'talk' : this.rest;
      if (clip !== this.shown) figure.play(clip, { fade: 0.45 });
      this.shown = clip;
    }
    figure.object.position.copy(at);
    figure.object.rotation.set(0, this.heading, 0);
    this.acting.undo();
    figure.step(dt);
    this.acting.update(this.heading, dt, time);
  }
}
