import * as THREE from 'three/webgpu';
import type { Turns } from './flight';

/** The joints of one leg at rest, from the hip down to the ankle, in the dragon's own measure: x to its left, y up, z ahead, the ground at 0. */
export type LegBones = readonly { name: string; at: THREE.Vector3 }[];
const SIDES = ['L', 'R'] as const;
export const LEG_BONES = SIDES.flatMap((s) => [['leg_front', 'leg_front_lower', 'leg_front_foot'], ['leg_rear', 'leg_rear_lower', 'leg_rear_hock', 'leg_rear_foot']].map((leg) => leg.map((n) => `${n}_${s}`)));
/** When in the round each of LEG_BONES is lifted: hind left, fore left, hind right, fore right, as every heavy animal walks. */
const TURN_OF = [0.25, 0, 0.75, 0.5];
/** Share of the round that a foot is in the air. */
const SWING = 0.38;
/** Which way the second joint folds, and how much of that the hock takes back. */
const FOLD = { front: -1, rear: 1 }, HOCK = -0.7;
const rad = THREE.MathUtils.degToRad(1);

interface Leg { bones: LegBones; front: boolean; /** Second joint in radians when the leg is straightest, and its length then and when it is folded. */ straight: number; most: number; least: number }
interface Foot { x: number; z: number; from: THREE.Vector2; swing: number; /** 0..1, how much of the weight it carries. */ load: number }
export interface Gait { x: number; z: number; heading: number; size: number; /** Metres that all four feet cover in one round. */ step: number; /** 0 on its feet, 1 on its belly. */ down: number; /** Off the ground, in a leap. */ air: boolean }
/** Degrees of each leg when it lies: thigh, shin, hock, foot. */
export interface Lying { front: readonly number[]; rear: readonly number[]; drop: number }

const v = new THREE.Vector3(), w = new THREE.Vector3(), q = new THREE.Quaternion(), turn = new THREE.Quaternion(), all = new THREE.Quaternion(), euler = new THREE.Euler(0, 0, 0, 'YXZ'), X = new THREE.Vector3(1, 0, 0);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * The feet of a dragon on the ground. Each stands where it was put down until it is lifted, whatever the body does above it, and the leg is bent to reach it. So no
 * foot can slide, a turn on the spot is made of steps, and the body leans over the feet that carry it.
 */
export class Footing {
  /** How the body moves over the feet: metres to its left, metres down, and degrees of nose-down and roll. */
  readonly body = { left: 0, drop: 0, pitch: 0, roll: 0 };
  readonly feet: Foot[] = LEG_BONES.map(() => ({ x: 0, z: 0, from: new THREE.Vector2(), swing: -1, load: 1 }));
  private legs: Leg[] = [];
  private phase = 0;
  private flying = 0;
  private readonly way = { x: 0, z: 0, spin: 0 };
  private last?: { x: number; z: number; heading: number };
  private readonly trail: number[] = [];

  /** Give it the build of the dragon, whenever that has changed. */
  measure(joint: (name: string) => THREE.Vector3): void {
    this.legs = LEG_BONES.map((names) => {
      const bones = names.map((name) => ({ name, at: joint(name) })), front = names[0]!.startsWith('leg_front');
      const leg: Leg = { bones, front, straight: 0, most: 0, least: 0 };
      for (let i = -60; i <= 60; i++) {
        const far = this.reach(leg, i * rad);
        if (far > leg.most) [leg.most, leg.straight] = [far, i * rad];
      }
      leg.least = this.reach(leg, leg.straight + (front ? FOLD.front : FOLD.rear) * 125 * rad);
      return leg;
    });
  }

  /** Forget where the feet stood. */
  reset(): void {
    this.last = undefined;
  }

  update(dt: number, gait: Gait, lying: Lying, turns: Turns): void {
    const { x, z, heading, size, step, down, air } = gait, { feet, body } = this;
    if (!this.last || Math.hypot(x - this.last.x, z - this.last.z) > 1.5 * size + 0.4) {
      this.last = { x, z, heading };
      feet.forEach((foot, i) => this.stand(foot, i, gait));
      this.trail.fill(heading);
      this.phase = 0;
      Object.assign(this.way, { x: 0, z: 0, spin: 0 });
      Object.assign(body, { left: 0, drop: 0, pitch: 0, roll: 0 });
    }
    // Eased, or a foot in the air would jump to a new place whenever the body stops short
    if (dt > 0) {
      const ease = 1 - Math.exp(-9 * dt), { way } = this;
      way.x += ((x - this.last.x) / dt - way.x) * ease;
      way.z += ((z - this.last.z) / dt - way.z) * ease;
      way.spin += (wrap(heading - this.last.heading) / dt - way.spin) * ease;
    }
    const { x: vx, z: vz, spin } = this.way;
    Object.assign(this.last, { x, z, heading });
    this.flying += ((air ? 1 : 0) - this.flying) * (1 - Math.exp(-16 * dt));

    // The round goes on for as long as there is way to make, or a foot stands too far from where it belongs
    const speed = Math.hypot(vx, vz) + Math.abs(spin) * 0.85 * size;
    const late = feet.some((foot, i) => { this.home(i, gait, w); return foot.swing >= 0 || Math.hypot(foot.x - w.x, foot.z - w.z) > 0.13 * size; });
    const resting = down > 0.35, lifted = feet.some((foot) => foot.swing >= 0);
    const pace = air || (resting && !lifted) ? 0 : Math.max(speed / step, late ? 1 / Math.sqrt(size) : 0), stance = pace > 0 ? (1 - SWING) / pace : 0;
    this.phase = (this.phase + pace * dt) % 1;
    feet.forEach((foot, i) => {
      if (air) return this.stand(foot, i, gait);
      const at = (this.phase - TURN_OF[i]! + 1) % 1;
      if (foot.swing < 0) {
        // Left too far behind, as when the body sets off at once, it steps out of turn, but never with the one beside it or as the third
        this.home(i, gait, w);
        const behind = Math.hypot(foot.x - w.x, foot.z - w.z) > 0.46 * size && feet[(i + 2) % 4]!.swing < 0 && feet.filter((f) => f.swing >= 0).length < 2;
        const due = at < 0.12 && feet.filter((f) => f.swing >= 0).length < 2;
        if (pace === 0 || resting || !(due || behind)) {
          foot.load += (1 - foot.load) * (1 - Math.exp(-12 * dt));
          return;
        }
        foot.from.set(foot.x, foot.z);
        foot.swing = 0;
      }
      foot.swing += (pace * dt) / SWING;
      if (foot.swing >= 1) foot.swing = 1;
      // It comes down ahead of its place by half the way that it will be left behind
      const left = ((1 - foot.swing) * SWING) / pace + stance / 2;
      this.home(i, { ...gait, x: x + vx * left, z: z + vz * left, heading: heading + spin * left }, w);
      const over = THREE.MathUtils.smoothstep(foot.swing, 0, 1);
      foot.x = foot.from.x + (w.x - foot.from.x) * over;
      foot.z = foot.from.y + (w.z - foot.from.y) * over;
      foot.load = 1 - Math.sin(foot.swing * Math.PI);
      if (foot.swing === 1) foot.swing = -1;
    });

    // The weight goes over the feet that carry it. Going down, the forelegs give way first, and they rise last
    const [cos, sin] = [Math.cos(heading), Math.sin(heading)];
    let left = 0, load = 0;
    for (const foot of feet) { left += foot.load * ((foot.x - x) * cos - (foot.z - z) * sin); load += foot.load; }
    const ease = 1 - Math.exp(-7 * dt), front = THREE.MathUtils.smoothstep(down, 0, 0.62), rear = THREE.MathUtils.smoothstep(down, 0.32, 1), walk = Math.min(speed / size, 1);
    body.left += (THREE.MathUtils.clamp((left / Math.max(load, 0.5)) * 0.42, -0.12 * size, 0.12 * size) * (1 - rear) - body.left) * ease;
    body.roll = (-body.left / size) * 26;
    body.drop = size * (lying.drop * (front + rear) / 2 + walk * (0.075 + 0.022 * Math.cos(this.phase * Math.PI * 4)));
    body.pitch = (front - rear) * 9 + walk * 0.9 * Math.sin(this.phase * Math.PI * 4);

    all.setFromEuler(euler.set(body.pitch * rad, 0, body.roll * rad)).invert();
    this.legs.forEach((leg, i) => {
      const foot = feet[i]!, ankle = leg.bones.at(-1)!.at;
      const dx = foot.x - x - body.left * cos, dz = foot.z - z + body.left * sin;
      const swing = foot.swing < 0 ? 0 : Math.sin(foot.swing * Math.PI);
      v.set((dx * cos - dz * sin) / size, ankle.y + (leg.front ? 0.20 : 0.15) * swing + body.drop / size, (dx * sin + dz * cos) / size).applyQuaternion(all);
      const folded = leg.front ? lying.front : lying.rear, lain = Math.max(THREE.MathUtils.smoothstep(leg.front ? front : rear, 0.45, 1), this.flying);
      // In a leap the legs hang
      this.bend(leg, v, swing * (leg.front ? 38 : 30), turns, lain, this.flying > 0.01 ? folded.map((d) => d * 0.35) : folded);
    });
    this.drag(dt, heading, size, turns);
  }

  /** The tail follows late: each piece of it takes over the heading of the one before it. */
  private drag(dt: number, heading: number, size: number, turns: Turns): void {
    const rate = 1 - Math.exp((-15 / Math.sqrt(Math.max(size, 0.1))) * dt);
    let before = heading;
    for (let i = 0; i < 8; i++) {
      const own = this.trail[i] ??= heading;
      this.trail[i] = own + wrap(before - own) * rate;
      const bend = THREE.MathUtils.clamp(wrap(this.trail[i]! - before) / rad, -22, 22), turn = turns[`tail_0${i + 1}`];
      if (turn) turn[1] += bend;
      before = this.trail[i]!;
    }
  }

  /** Where a foot belongs under the body. */
  private home(i: number, { x, z, heading, size }: Gait, out: THREE.Vector3): THREE.Vector3 {
    const ankle = this.legs[i]!.bones.at(-1)!.at, [cos, sin] = [Math.cos(heading), Math.sin(heading)];
    return out.set(x + (ankle.x * cos + ankle.z * sin) * size, 0, z + (ankle.z * cos - ankle.x * sin) * size);
  }

  private stand(foot: Foot, i: number, gait: Gait): void {
    this.home(i, gait, w);
    Object.assign(foot, { x: w.x, z: w.z, swing: -1, load: 1 });
  }

  /** The way from the hip to the ankle when the second joint is turned by so much. */
  private chain({ bones }: Leg, bend: number, out: THREE.Vector3): THREE.Vector3 {
    const last = bones.length - 1;
    out.copy(bones[last]!.at).sub(bones[last - 1]!.at);
    if (last === 3) out.applyAxisAngle(X, bend * HOCK).add(bones[2]!.at).sub(bones[1]!.at);
    return out.applyAxisAngle(X, bend).add(bones[1]!.at).sub(bones[0]!.at);
  }

  private readonly leg = new THREE.Vector3();
  private reach(leg: Leg, bend: number): number {
    return this.chain(leg, bend, this.leg).length();
  }

  /** Bend a leg so that its ankle comes to a place, with its foot level but for `tip` degrees. lain: how much of the lying pose shows instead. */
  private bend(leg: Leg, to: THREE.Vector3, tip: number, turns: Turns, lain: number, folded: readonly number[]): void {
    const { bones, front } = leg, d = to.sub(bones[0]!.at), far = THREE.MathUtils.clamp(d.length(), leg.least, leg.most * 0.998), fold = (front ? FOLD.front : FOLD.rear) * 125 * rad;
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (this.reach(leg, leg.straight + fold * mid) > far) lo = mid; else hi = mid;
    }
    const second = leg.straight + fold * lo, way = this.chain(leg, second, this.leg);
    d.setLength(way.length());
    // First out to the side, then forward or back
    const wide = Math.hypot(way.x, way.y), side = -Math.acos(THREE.MathUtils.clamp(d.x / wide, -1, 1)) - Math.atan2(way.y, way.x);
    const thigh = wrap(Math.atan2(d.z, d.y) - Math.atan2(way.z, way.x * Math.sin(side) + way.y * Math.cos(side)));
    const hock = bones.length === 4 ? second * HOCK : 0;
    // The foot takes back all that was turned above it
    q.setFromEuler(euler.set(thigh, 0, side)).multiply(turn.setFromAxisAngle(X, second + hock)).invert().multiply(turn.setFromAxisAngle(X, tip * rad));
    euler.setFromQuaternion(q, 'YXZ');
    const put = (i: number, x: number, y: number, z: number) => { const share = 1 - lain; turns[bones[i]!.name] = [(x / rad) * share + folded[i]! * lain, (y / rad) * share, (z / rad) * share]; };
    const foot: [number, number, number] = [euler.x, euler.y, euler.z];
    put(0, thigh, 0, side);
    put(1, second, 0, 0);
    if (bones.length === 4) put(2, hock, 0, 0);
    put(bones.length - 1, ...foot);
  }
}
