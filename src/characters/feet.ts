import * as THREE from 'three/webgpu';
import type { Collider } from '../physics/collider';

const { clamp } = THREE.MathUtils;
const [hip, knee, ankle, goal, axis, toKnee, toAnkle, from, to] = Array.from({ length: 9 }, () => new THREE.Vector3());
const [turn, parent, back, facing] = Array.from({ length: 4 }, () => new THREE.Quaternion());

function swing(bone: THREE.Object3D, way: THREE.Vector3, wanted: THREE.Vector3): void {
  turn.setFromUnitVectors(way.normalize(), wanted.normalize());
  bone.parent!.getWorldQuaternion(parent);
  back.copy(parent).invert();
  bone.quaternion.premultiply(back.multiply(turn).multiply(parent));
  bone.updateMatrixWorld(true);
}

/** Bend a limb of two bones until its end is at a place in the world, in the plane it bends in already. The end keeps its direction. */
export function limbTo(upper: THREE.Object3D, lower: THREE.Object3D, end: THREE.Object3D, place: THREE.Vector3): void {
  end.getWorldQuaternion(facing);
  upper.getWorldPosition(hip); lower.getWorldPosition(knee); end.getWorldPosition(ankle);
  const l1 = hip.distanceTo(knee), l2 = knee.distanceTo(ankle), far = clamp(hip.distanceTo(place), Math.abs(l1 - l2) * 1.05, (l1 + l2) * 0.997);
  toKnee.copy(knee).sub(hip);
  toAnkle.copy(ankle).sub(knee);
  axis.crossVectors(toKnee, toAnkle);
  if (axis.lengthSq() > 1e-8) {
    const now = toKnee.clone().negate().angleTo(toAnkle), wanted = Math.acos(clamp((l1 * l1 + l2 * l2 - far * far) / (2 * l1 * l2), -1, 1));
    swing(lower, toAnkle.clone(), toAnkle.applyAxisAngle(axis.normalize(), now - wanted));
    end.getWorldPosition(ankle);
  }
  swing(upper, ankle.sub(hip), goal.copy(place).sub(hip));
  end.parent!.getWorldQuaternion(parent).invert();
  end.quaternion.copy(parent.multiply(facing));
  end.updateMatrixWorld(true);
}

/** Metres that a foot may be lifted or lowered, and how quickly it follows the ground, per second. */
const MOST = 0.34, PACE = 14;

/** Puts each foot on the ground that is really under it: on stairs, slopes and stones. The clips only know level floors. */
export class Feet {
  /** Where the clip alone has the hips. */
  private readonly rest: THREE.Vector3;
  private readonly legs: { upper: THREE.Object3D; lower: THREE.Object3D; foot: THREE.Object3D; toe: THREE.Object3D; off: number; tilt: number }[];

  constructor(private readonly body: THREE.Object3D, private readonly hips: THREE.Object3D, private readonly solids: Collider) {
    const bone = (name: string) => body.getObjectByName(name)!;
    this.rest = hips.position.clone();
    this.legs = ['L', 'R'].map((s) => ({ upper: bone(`thigh_${s}`), lower: bone(`shin_${s}`), foot: bone(`foot_${s}`), toe: bone(`toe_${s}`), off: 0, tilt: 0 }));
  }

  /** How far the ground at a place lies above the level of the body, or undefined where there is none near. */
  private ground(x: number, y: number, z: number): number | undefined {
    from.set(x, y + 0.55, z);
    to.set(x, y - 0.5, z);
    const share = this.solids.sweep(from, to, 0.04);
    return share <= 0.02 || share >= 1 ? undefined : from.y + (to.y - from.y) * share - 0.06 - y; // the sweep ends two centimetres early
  }

  /** Before the clip moves on: it no longer sets a bone that it holds still. */
  lift(): void {
    this.hips.position.copy(this.rest);
  }

  /** After the clip has set the pose and the body has its place. on: whether the clip that plays stands on the ground. */
  update(dt: number, on: boolean): void {
    this.rest.copy(this.hips.position);
    const { body, hips, legs } = this, share = 1 - Math.exp(-PACE * dt);
    body.updateWorldMatrix(true, true);
    body.getWorldPosition(from);
    const level = from.y, ahead = toKnee.set(0, 0, 1).applyQuaternion(body.getWorldQuaternion(turn)).setY(0).normalize().clone();
    for (const leg of legs) {
      leg.foot.getWorldPosition(ankle);
      const { x, z } = ankle, heel = on ? this.ground(x - ahead.x * 0.03, level, z - ahead.z * 0.03) : undefined, ball = on ? this.ground(x + ahead.x * 0.15, level, z + ahead.z * 0.15) : undefined;
      // The foot stands on the higher of the two, and leans towards the lower if that is a slope and not the edge of a step
      const best = Math.max(heel ?? ball ?? 0, ball ?? heel ?? 0), slope = heel === undefined || ball === undefined || Math.abs(ball - heel) > 0.13 ? 0 : (ball - heel) / 0.18;
      leg.off += (clamp(best, -MOST, MOST) - leg.off) * share;
      leg.tilt += (Math.atan(slope) - leg.tilt) * share;
    }
    // The lower foot has to reach the ground, so the whole body comes down by as much
    const sunk = Math.min(legs[0]!.off, legs[1]!.off, 0);
    if (Math.max(Math.abs(legs[0]!.off), Math.abs(legs[1]!.off), Math.abs(legs[0]!.tilt), Math.abs(legs[1]!.tilt)) < 0.008) return;
    const places = legs.map(({ foot, off }) => foot.getWorldPosition(new THREE.Vector3()).setY(foot.getWorldPosition(ankle).y + off));
    hips.getWorldPosition(goal);
    goal.y += sunk;
    hips.position.copy(hips.parent!.worldToLocal(goal));
    hips.updateMatrixWorld(true);
    legs.forEach(({ upper, lower, foot, tilt }, i) => {
      limbTo(upper, lower, foot, places[i]!);
      if (Math.abs(tilt) < 0.004) return;
      axis.set(ahead.z, 0, -ahead.x);
      turn.setFromAxisAngle(axis, -tilt);
      foot.parent!.getWorldQuaternion(parent);
      back.copy(parent).invert();
      foot.quaternion.premultiply(back.multiply(turn).multiply(parent));
      foot.updateMatrixWorld(true);
    });
  }
}
