import * as THREE from 'three/webgpu';
import { Spring } from '../dragon/spring';
import type { Gesture } from '../story/talk';
import { bend, type Gaze, type Reach } from './actor';
import type { Expression, Mood } from './expression';

const { lerp, smoothstep } = THREE.MathUtils;

/** How a mood sits in the body. Degrees, but for lift and sway. */
interface Bearing { /** Bowed forwards. */ bow: number; /** Head down, on top of the bow. */ nod: number; /** Head on one side. */ tilt: number; /** Shoulders drawn up, 0 to 1. */ lift: number; /** How much the weight shifts. */ sway: number; /** Breaths per second. */ breath: number }
const BEARINGS: Readonly<Record<Mood, Bearing>> = {
  calm: { bow: 0, nod: 0, tilt: 0, lift: 0, sway: 1, breath: 0.25 },
  warm: { bow: 5, nod: -1, tilt: 5, lift: 0, sway: 1.1, breath: 0.24 },
  amused: { bow: -2, nod: -3, tilt: 8, lift: 0.1, sway: 1.5, breath: 0.32 },
  awed: { bow: -4, nod: -6, tilt: 2, lift: 0.2, sway: 0.3, breath: 0.16 },
  proud: { bow: -7, nod: -3, tilt: 0, lift: -0.2, sway: 0.7, breath: 0.24 },
  afraid: { bow: 5, nod: -2, tilt: 0, lift: 0.9, sway: 0.5, breath: 0.6 },
  angry: { bow: 8, nod: 4, tilt: 0, lift: 0.45, sway: 0.5, breath: 0.42 },
  grieving: { bow: 11, nod: 11, tilt: 3, lift: -0.3, sway: 0.5, breath: 0.18 },
  strained: { bow: 6, nod: 3, tilt: -2, lift: 0.6, sway: 0.4, breath: 0.5 },
};

/** Seconds that a gesture lasts. The arms come back by themselves. */
export const GESTURE_FOR: Readonly<Record<Gesture, number>> = { none: 0, nod: 1.1, shake_head: 1.5, shrug: 1.5, point: 1.9, offer: 3, step_in: 1.2, turn_away: 0, hand_to_chest: 2.4, arms_crossed: 0, lower_head: 2.6 };

const spot = new THREE.Vector3(), other = new THREE.Vector3(), up = new THREE.Vector3(), fore = new THREE.Vector3(), side = new THREE.Vector3();
const basis = new THREE.Matrix4(), want = new THREE.Quaternion(), have = new THREE.Quaternion(), above = new THREE.Quaternion();
const FROM_CLIP = ['spine_01', 'spine_02', 'spine_03', 'neck', 'head', 'clavicle_L', 'clavicle_R', 'upper_arm_L', 'upper_arm_R', 'forearm_L', 'forearm_R', 'hand_L', 'hand_R'] as const;
type Bone = (typeof FROM_CLIP)[number];

/**
 * What a body adds to its clip while somebody talks or listens: a bearing that follows the mood, breath, small beats of the head with the words,
 * gestures of the hands, and eyes, then head, that go to whoever matters.
 *
 *   acting.undo();        // before the clip moves on: a clip at rest does not set its bones again, so ours would add up
 *   figure.step(dt);
 *   acting.update(...);
 */
export class Acting {
  mood: Mood = 'calm';
  /** 0 to 1, for example less for those who only listen. */
  strength = 1;
  /** What the eyes rest on, for a body whose head is turned by somebody else. */
  eyes?: THREE.Vector3 | undefined;
  /** 0 to 1, from Talk.loud. */
  speaking = 0;
  line: Expression['line'];
  /** Where a pointing finger goes. */
  toward?: THREE.Vector3 | undefined;
  /** A hand that a scene leads by itself. Gestures leave it alone. */
  lead?: THREE.Vector3 | undefined;
  /** Degrees of leaning over to somebody small. */
  lean = 0;
  /** The palm of the leading hand faces up. */
  open = false;
  gesture: Gesture = 'none';
  /** Seconds since the gesture began. */
  private t = 0;
  private readonly now: Bearing = { ...BEARINGS.calm };
  private readonly palm = new Spring(6);
  private readonly leaning = new Spring(3.2);
  private readonly shoulders = new Spring(9);
  private readonly holding = { right: false, left: false };
  private beat = 0;
  private time = Math.random() * 60;
  private readonly bones = new Map<Bone, { bone: THREE.Object3D; rest: THREE.Quaternion }>();
  private changed = false;

  /** gaze is left out for a body whose head is turned by somebody else. */
  constructor(readonly body: THREE.Object3D, private readonly face: Expression, readonly gaze: Gaze | undefined, readonly right: Reach, readonly left: Reach) {
    for (const name of FROM_CLIP) {
      const bone = body.getObjectByName(name);
      if (bone) this.bones.set(name, { bone, rest: bone.quaternion.clone() });
    }
  }

  /** Start a gesture. Standing with crossed arms lasts until the next one. */
  make(gesture: Gesture, toward?: THREE.Vector3): void {
    this.gesture = gesture;
    this.toward = toward;
    this.t = 0;
  }

  /** Back to nobody in particular. */
  rest(): void {
    this.mood = 'calm';
    this.speaking = 0;
    this.line = this.eyes = this.lead = this.toward = this.right.to = this.left.to = undefined;
    this.open = false;
    this.lean = 0;
    this.gesture = 'none';
    if (this.gaze) this.gaze.at = undefined;
    Object.assign(this.face, { mood: 'calm', strength: 0, speaking: 0, line: undefined, look: undefined });
  }

  undo(): void {
    if (this.changed) for (const { bone, rest } of this.bones.values()) bone.quaternion.copy(rest);
    this.changed = false;
  }

  private bow(name: Bone, x: number, y: number, z: number): void {
    const found = this.bones.get(name);
    if (found) bend(this.body, found.bone, x, y, z);
  }

  /** A place beside the body: metres to its left, up and ahead. */
  private place(out: THREE.Vector3, left: number, height: number, ahead: number): THREE.Vector3 {
    return this.body.localToWorld(out.set(left, height, ahead));
  }

  /** clock is the time of the world, for the eyes. */
  update(heading: number, dt: number, clock: number): void {
    const { body, now, gesture } = this;
    this.time += dt;
    this.t += dt;
    for (const { bone, rest } of this.bones.values()) rest.copy(bone.quaternion);
    this.changed = true;
    body.updateMatrixWorld(true);
    const { time, t } = this, aim = BEARINGS[this.mood], share = 1 - Math.exp(-2.6 * dt);
    for (const key of Object.keys(now) as (keyof Bearing)[]) now[key] += (aim[key] * (key === 'breath' || key === 'sway' ? 1 : this.strength) - now[key]) * share;
    const long = GESTURE_FOR[gesture], live = long ? smoothstep(t, 0, 0.25) * (1 - smoothstep(t, long - 0.35, long)) : gesture === 'none' ? 0 : 1;

    // Words move the head a little: down on what is stressed, and never twice the same
    this.beat += ((this.speaking) - this.beat) * (1 - Math.exp(-9 * dt));
    const words = this.beat * (Math.sin(time * 4.7) * 1.5 + Math.sin(time * 2.9 + 1) * 1.4), breath = Math.sin(time * now.breath * Math.PI * 2);
    let nod = now.nod + words + breath * 0.4, turn = Math.sin(time * 0.61) * now.sway * 1.4 + this.beat * Math.sin(time * 1.9) * 2, tilt = now.tilt + Math.sin(time * 0.43 + 2) * now.sway * 1.1, lift = now.lift * 7, bow = now.bow + this.leaning.toward(this.lean, dt);
    if (gesture === 'nod') nod += live * 9 * Math.sin(Math.min(t / long, 1) * Math.PI * 4) ** 2;
    if (gesture === 'shake_head') turn += live * 7 * (1 - (0.55 * t) / long) * Math.sin((t / long) * Math.PI * 3.4); // once each way, and dying away
    if (gesture === 'lower_head') { nod += live * 19; bow += live * 8; }
    if (gesture === 'step_in') bow += live * 5;
    lift += this.shoulders.toward(gesture === 'shrug' ? live * 15 : 0, dt);
    this.bow('spine_01', bow * 0.35, 0, Math.sin(time * 0.37) * now.sway * 0.9);
    this.bow('spine_02', bow * 0.35 + breath * 0.8, 0, 0);
    this.bow('spine_03', bow * 0.3 - breath * 0.9, turn * 0.15, 0);
    this.bow('clavicle_L', 0, 0, lift + breath * 0.8);
    this.bow('clavicle_R', 0, 0, -lift - breath * 0.8);
    // The head stays level while the back bows, unless the mood wants it down
    this.bow('neck', nod * 0.4 - bow * 0.35, turn * 0.35, tilt * 0.4);
    this.bow('head', nod * 0.6 - bow * 0.35, turn * 0.5, tilt * 0.6);
    this.gaze?.update(heading, dt, clock);

    let palm = this.open && this.lead ? 1 : 0;
    let right = this.lead, left: THREE.Vector3 | undefined;
    if (!this.lead && live > 0.05 && t < Math.max(long - 0.4, 0.1) || gesture === 'arms_crossed') {
      if (gesture === 'point' && this.toward) {
        // An arm's length from the shoulder, not at full stretch
        this.bones.get('upper_arm_R')!.bone.getWorldPosition(other);
        right = spot.copy(this.toward).sub(other).setLength(0.52).add(other).clone();
      } else if (gesture === 'offer') { right = this.place(spot, -0.1, 1.08, 0.46).clone(); palm = 1; }
      else if (gesture === 'hand_to_chest') right = this.place(spot, 0.03, 1.27, 0.22).clone();
      else if (gesture === 'shrug') { right = this.place(spot, -0.42, 1.02, 0.26).clone(); left = this.place(spot, 0.42, 1.02, 0.26).clone(); palm = 0.8; }
      else if (gesture === 'arms_crossed') { right = this.place(spot, 0.17, 1.17, 0.24).clone(); left = this.place(spot, -0.17, 1.12, 0.27).clone(); }
    }
    // Whoever leads the hands from outside may go on doing so
    if (right || this.holding.right) this.right.to = right;
    if (left || this.holding.left) this.left.to = left;
    this.holding.right = !!right; this.holding.left = !!left;
    this.right.update(dt);
    this.left.update(dt);
    const up1 = this.palm.toward(palm, dt);
    if (up1 > 0.02) { this.turnUp('R', up1); if (gesture === 'shrug') this.turnUp('L', up1); }

    const { face } = this;
    face.mood = this.mood; face.strength = this.strength; face.speaking = this.speaking; face.line = this.line; face.look = this.gaze ? this.gaze.at : this.eyes;
  }

  /** Turn an open hand so that something could lie on it. */
  private turnUp(hand: 'L' | 'R', share: number): void {
    const bone = this.bones.get(`hand_${hand}`)?.bone, socket = this.body.getObjectByName(`socket_hand_${hand}`) ?? bone;
    if (!bone || !socket) return;
    // +y of the socket runs out of the thumb side, +z along the fingers: fingers ahead and a little up, the thumb outwards
    socket.getWorldQuaternion(have);
    fore.set(hand === 'R' ? 0.15 : -0.15, 0.12, 1).transformDirection(this.body.matrixWorld);
    up.set(hand === 'R' ? -1 : 1, 0, 0).transformDirection(this.body.matrixWorld);
    side.crossVectors(up, fore).normalize();
    up.crossVectors(fore, side).normalize();
    want.setFromRotationMatrix(basis.makeBasis(side, up, fore));
    // The bone turns as much as the socket has to
    want.multiply(have.invert());
    above.identity().slerp(want, lerp(0, 1, Math.min(share, 1)));
    bone.parent!.getWorldQuaternion(have);
    bone.quaternion.premultiply(above.premultiply(want.copy(have).invert()).multiply(have));
    bone.updateMatrixWorld(true);
  }
}
