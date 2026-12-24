import * as THREE from 'three/webgpu';
import type { Collider } from '../physics/collider';
import { wrap, type Vec3 } from '../physics/flightModel';

/** The near plane is 0.25 m away on foot, so rock may come this close to the camera. */
export const FOOT_NEAR = 0.25;
const RADIUS = 0.42;
const DISTANCE = 4.3;
const HEIGHT = 1.55;
const FOV = 60;
/** Metres kept from rough rock, unless that would bring the camera closer than this to the walker. */
const BERTH = 1.9, CLOSE = 2.3;
/** Metres of open air wanted above the line of sight, and the tilt from which the camera looks where there is less. */
const ROOF = 1, STOOP = 0.06;
/** Seconds without a hand on the camera until it drifts back behind the walker. */
const PATIENCE = 1.4;

const body = new THREE.Vector3(), pivot = new THREE.Vector3(), goal = new THREE.Vector3(), eye = new THREE.Vector3(), look = new THREE.Vector3();
const matrix = new THREE.Matrix4();
const facing = new THREE.Quaternion();

/** Looks over the shoulder of someone on foot. It pulls in before rock could come between. */
export class FootCamera {
  /** Where the camera looks, as a heading. */
  yaw = 0;
  private tilt = -0.16;
  private reach = DISTANCE;
  private untouched = PATIENCE;
  private lift = 0;
  private readonly from = new THREE.Vector3();
  private readonly fromFacing = new THREE.Quaternion();
  private fromFov = FOV;
  private age = Infinity;
  private blend = 0.8;
  private shotShare = 0;
  /** The next shot has nothing to glide over from. */
  private fresh = true;
  private readonly shotFrom = new THREE.Vector3();
  private readonly shotAt = new THREE.Vector3();
  /** A fixed view for a quiet moment. The camera eases to it and back. */
  shot?: { from: THREE.Vector3; at: THREE.Vector3 };

  /** A heading worth watching, for example in a fight. The camera turns to it sooner and stands further back. */
  attend?: number;
  /** Among natural rock, which is drawn up to a metre and a half rougher than it is felt: keep well away from it. */
  wary = false;
  private back = 1;
  /** 0..1: how far the camera stoops under a low roof. */
  private stoop = 0;

  constructor(private readonly camera: THREE.PerspectiveCamera, private readonly solids: Collider) {}

  /** How often it has cut, for whoever smooths the picture over time. */
  cuts = 0;

  /** Cut to a place behind someone who looks along yaw. */
  cut(yaw: number, tilt = -0.16): void {
    this.cuts++;
    this.yaw = yaw;
    this.tilt = tilt;
    this.reach = DISTANCE;
    this.lift = this.shotShare = this.stoop = 0;
    this.shot = undefined;
    this.fresh = true;
    this.age = Infinity;
  }

  /** Travel there from wherever the camera is now. */
  arrive(yaw: number, seconds = 0.8): void {
    this.cut(yaw);
    this.cuts--;
    this.from.copy(this.camera.position);
    this.fromFacing.copy(this.camera.quaternion);
    this.fromFov = this.camera.fov;
    this.age = 0;
    this.blend = seconds;
  }

  /** feet is the walker, heading where they face, and moving how much of a run they are in. turn and tilt come from the player. */
  update(feet: Vec3, heading: number, moving: number, turn: number, tilt: number, dt: number): void {
    const { camera } = this;
    const follow = (rate: number) => 1 - Math.exp(-rate * dt);
    this.yaw = wrap(this.yaw + turn);
    this.tilt = Math.max(-1.1, Math.min(0.6, this.tilt + tilt));
    this.untouched = turn || tilt ? 0 : this.untouched + dt;
    if (this.attend !== undefined && this.untouched > 0.6) this.yaw = wrap(this.yaw + wrap(this.attend - this.yaw) * follow(2.6));
    this.back += ((this.attend === undefined ? 1 : 1.4) - this.back) * follow(2);
    const distance = DISTANCE * this.back;
    const off = wrap(heading - this.yaw);
    // Walking towards the camera is no reason to swing it round
    if (this.attend === undefined && this.untouched > PATIENCE && moving > 0.1 && Math.abs(off) < 2.3) {
      this.yaw += off * follow(1.7 * moving);
      this.tilt += (-0.16 - this.tilt) * follow(0.8 * moving);
    }
    // Steps and small hops should not shake the view
    this.lift += (feet.y - this.lift) * (Math.abs(feet.y - this.lift) > 1.2 ? 1 : follow(11));

    const height = feet.y + Math.max(-0.4, Math.min(0.4, this.lift - feet.y));
    body.set(feet.x, height + 0.85, feet.z);
    pivot.set(feet.x, height + HEIGHT, feet.z);
    pivot.lerpVectors(body, pivot, this.solids.sweep(body, pivot, 0.25));
    const aim = (tilt: number) => goal.set(-Math.sin(this.yaw) * Math.cos(tilt), -Math.sin(tilt), -Math.cos(this.yaw) * Math.cos(tilt)).multiplyScalar(distance).add(pivot);
    // Rock is drawn rougher than it is felt, so a roof just above the line of sight can hang into the picture. Look from lower down
    aim(this.tilt).y += ROOF;
    const low = this.solids.sweep(body.copy(pivot).setY(pivot.y + ROOF), goal, RADIUS) < 1;
    this.stoop += ((low ? 1 : 0) - this.stoop) * follow(low ? 5 : 1.5);
    aim(this.tilt + Math.max(STOOP - this.tilt, 0) * this.stoop);
    let free = Math.max(0.25, this.solids.sweep(pivot, goal, RADIUS) * distance);
    if (this.wary) free = Math.max(Math.min(free, CLOSE), this.solids.sweep(body.copy(pivot).setY(pivot.y + ROOF), look.copy(goal).setY(goal.y + ROOF), BERTH) * distance);
    this.reach = Math.min(free, this.reach + (distance - this.reach) * follow(3));
    eye.copy(pivot).lerp(goal, this.reach / distance);
    look.copy(pivot).lerp(goal, -1);

    this.shotShare += ((this.shot ? 1 : 0) - this.shotShare) * follow(2.2);
    this.fresh ||= !this.shot && this.shotShare < 0.02;
    if (this.shot) {
      if (this.fresh) { this.shotFrom.copy(this.shot.from); this.shotAt.copy(this.shot.at); this.fresh = false; }
      this.shotFrom.lerp(this.shot.from, follow(2)); this.shotAt.lerp(this.shot.at, follow(2.5));
    }
    if (this.shotShare > 0.001) {
      const share = THREE.MathUtils.smoothstep(this.shotShare, 0, 1);
      eye.lerp(this.shotFrom, share);
      look.lerp(this.shotAt, share);
    }

    facing.setFromRotationMatrix(matrix.lookAt(eye, look, THREE.Object3D.DEFAULT_UP));
    let fov = FOV;
    this.age += dt;
    if (this.age < this.blend) {
      const share = THREE.MathUtils.smootherstep(this.age / this.blend, 0, 1);
      eye.lerpVectors(this.from, eye, share);
      facing.slerpQuaternions(this.fromFacing, facing, share);
      fov = THREE.MathUtils.lerp(this.fromFov, FOV, share);
    }
    camera.position.copy(eye);
    camera.quaternion.copy(facing);
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }
}
