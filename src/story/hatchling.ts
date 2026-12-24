import * as THREE from 'three/webgpu';
import type { Dragon } from '../dragon/dragon';
import type { Turns } from '../dragon/flight';
import { wrap } from '../physics/flightModel';

/** What the hatchling is doing, each from 0 to 1. They mix, and ease in and out by themselves. */
export interface Feelings { /** Head on one side. */ tilt: number; /** Low on its belly. */ crouch: number; /** Rolled up to sleep. */ curl: number; shake: number; /** Mouth open. */ gape: number; /** Head thrown forward. */ peck: number; /** Wings half open. */ flutter: number }
/** Metres that all four feet cover in one round. */
const STEP = 0.34;
const CALM: Feelings = { tilt: 0, crouch: 0, curl: 0, shake: 0, gape: 0, peck: 0, flutter: 0 };
const PACE = 0.55;
/** The stage's own size is 0.6 m from nose to tail, which is lost beside Kael. This is a big cat. */
const SIZE = 1.55;

/** Newly hatched Vael on the ground: walks to places, looks at things and shows feelings. */
export class Hatchling {
  readonly at = new THREE.Vector3();
  heading = 0;
  /** What it wants to show now. */
  readonly wants: Feelings = { ...CALM };
  /** Where it is going, and what it looks at. */
  goal?: THREE.Vector3;
  watch?: THREE.Vector3;
  shown = false;
  private readonly now: Feelings = { ...CALM };
  private readonly turns: Turns = {};
  private stride = 0;
  private gait = 0;
  private lookY = 0;
  private lookX = 0;

  constructor(private readonly dragon: Dragon) {}

  hide(): void {
    this.shown = false;
    this.dragon.place(undefined, undefined, false);
  }

  put(at: THREE.Vector3, heading: number): void {
    this.at.copy(at);
    this.heading = heading;
    this.goal = this.watch = undefined;
    Object.assign(this.wants, CALM);
    Object.assign(this.now, CALM);
    this.shown = true;
  }

  get walking(): boolean {
    return !!this.goal;
  }

  /** Where its mouth is, roughly. */
  mouth(out: THREE.Vector3): THREE.Vector3 {
    const socket = this.dragon.socket('socket_breath_origin');
    return socket ? socket.getWorldPosition(out) : out.copy(this.at).setY(this.at.y + 0.2);
  }

  update(dt: number, time: number): void {
    if (!this.shown) return;
    const { now, wants, at, turns } = this;
    const follow = (rate: number) => 1 - Math.exp(-rate * dt);
    for (const key of Object.keys(now) as (keyof Feelings)[]) now[key] += (wants[key] - now[key]) * follow(key === 'peck' || key === 'gape' || key === 'shake' ? 16 : 5);

    let pace = 0;
    const face = this.goal ?? this.watch;
    if (this.goal) {
      const dx = this.goal.x - at.x, dz = this.goal.z - at.z, left = Math.hypot(dx, dz);
      if (left < 0.04) this.goal = undefined;
      else {
        pace = Math.min(PACE, left / Math.max(dt, 1e-3));
        at.x += (dx / left) * pace * dt; at.z += (dz / left) * pace * dt;
      }
    }
    const off = face ? wrap(Math.atan2(face.x - at.x, face.z - at.z) - this.heading) : 0;
    // The body only turns when the neck cannot reach
    if (this.goal || Math.abs(off) > 0.5) this.heading += off * follow(this.goal ? 5 : 2.4);
    this.gait += ((pace > 0.05 ? 1 : 0) - this.gait) * follow(9);
    this.stride += pace * dt;
    const look = this.watch;
    const wantY = look ? THREE.MathUtils.clamp(wrap(Math.atan2(look.x - at.x, look.z - at.z) - this.heading) * 57.3, -75, 75) : 0;
    const wantX = look ? THREE.MathUtils.clamp(Math.atan2(look.y - at.y - 0.28, Math.hypot(look.x - at.x, look.z - at.z)) * 57.3, -40, 62) : 0;
    this.lookY += (wantY * (1 - now.curl) - this.lookY) * follow(6);
    this.lookX += (wantX * (1 - now.curl) - this.lookX) * follow(6);

    const breath = Math.sin(time * 2.6), sleep = now.curl;
    const wag = Math.sin(time * 3.1) * (1 - sleep), shiver = Math.sin(time * 34) * now.shake;
    const set = (name: string, x: number, y: number, z: number) => { turns[name] = [x, y, z]; };
    const pair = (name: string, x: number, y: number, z: number) => { set(`${name}_L`, x, y, z); set(`${name}_R`, x, -y, -z); };
    set('root', 0, 0, shiver * 7);
    set('jaw', -3.5 + 26 * now.gape, 0, 0);
    // Looking up is a negative turn about x, as in FlyingBody
    for (let i = 1; i <= 4; i++) set(`neck_0${i}`, -this.lookX * 0.13 - 7 + now.peck * 15 + sleep * 15 + breath * 0.5, this.lookY * 0.16 + sleep * 27, shiver * 4 + now.tilt * 3);
    set('head', -this.lookX * 0.3 + 20 - now.peck * 12, this.lookY * 0.34 + sleep * 18, now.tilt * 27 + shiver * 8);
    for (let i = 1; i <= 8; i++) set(`tail_0${i}`, i < 3 ? 6 : -4, wag * (4 + i) * (0.6 + this.gait * 0.5) - sleep * 21, 0);
    const open = now.flutter * (0.75 + 0.25 * Math.sin(time * 17));
    const fold = 1 - open * 0.8;
    pair('wing_shoulder', 0, 34 * fold, -6 * fold + open * 26 + shiver * 3);
    pair('wing_elbow', 0, -62 * fold, -6 * fold);
    pair('wing_wrist', 0, 98 * fold, -4 * fold);
    for (let i = 1; i <= 5; i++) pair(`wing_finger_${i}`, 0, (3 - i) * 13 * fold, -1);
    // Opposite corners step together. Lying down folds everything
    const down = Math.max(now.crouch * 0.6, sleep);
    for (const [side, s] of [['L', 1], ['R', -1]] as const) {
      const a = (this.stride / STEP) * Math.PI * 2;
      const front = Math.sin(a) * s * this.gait, rear = -front;
      const liftF = Math.max(0, Math.cos(a) * s) * this.gait, liftR = Math.max(0, -Math.cos(a) * s) * this.gait;
      set(`leg_front_${side}`, -front * 24 + down * 44, 0, 0);
      set(`leg_front_lower_${side}`, -liftF * 42 - down * 86, 0, 0);
      set(`leg_front_foot_${side}`, liftF * 30 + down * 42, 0, 0);
      set(`leg_rear_${side}`, -rear * 22 - down * 40, 0, 0);
      set(`leg_rear_lower_${side}`, liftR * 34 + down * 76, 0, 0);
      set(`leg_rear_hock_${side}`, -liftR * 24 - down * 48, 0, 0);
      set(`leg_rear_foot_${side}`, liftR * 10 + down * 12, 0, 0);
    }
    const drop = down * 0.085 - Math.abs(Math.sin((this.stride / STEP) * Math.PI * 2)) * 0.018 * this.gait;
    this.dragon.stand('stage_0_hatchling', spot.copy(at).setY(at.y - drop), this.heading, turns, SIZE);
  }
}

const spot = new THREE.Vector3();
