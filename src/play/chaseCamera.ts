import * as THREE from 'three/webgpu';
import type { Collider } from '../physics/collider';
import { wrap, type FlightState } from '../physics/flightModel';
import { Aim } from './aim';

/** The camera's near plane is 1 m away and its corners reach about 2 m, so nothing solid may come closer than this. */
export const CAMERA_RADIUS = 2.1;
const DISTANCE = 13;
const HEIGHT = 2.7;
const FOV = { slow: 56, fast: 77 };
/** How far behind and above the camera flies, how near rock it may come, and seconds until it is in place. */
export interface ChaseShape { distance: number; height: number; radius: number; arrive: number }
/** Seconds in which the view travels from wherever it was to behind the dragon. */
const ARRIVE = 1.6;
const DRAGON_SHAPE: ChaseShape = { distance: DISTANCE, height: HEIGHT, radius: CAMERA_RADIUS, arrive: ARRIVE };

const back = new THREE.Vector3(), goal = new THREE.Vector3(), rise = new THREE.Vector3(), eye = new THREE.Vector3(), focus = new THREE.Vector3();
const matrix = new THREE.Matrix4();
const facing = new THREE.Quaternion();
const twist = new THREE.Quaternion();
const FORWARD = new THREE.Vector3(0, 0, 1);

export type Attitude = Pick<FlightState, 'heading' | 'pitch' | 'bank'> & { x: number; y: number; z: number };

/**
 * Follows behind the dragon. Directions are damped and distances are not, so the dragon never slips away at speed. The mouse turns it without any damping: see aim.ts.
 * All damping is by elapsed time, so the path is the same at any frame rate.
 */
export class ChaseCamera {
  /** Where the camera looks. Let it steer() before each frame of flight. */
  readonly aim: Aim;
  private roll = 0;
  private stretch = 0;
  private reach: number;
  private shake = 0;
  private age = 0;
  /** Something to keep in the picture besides the dragon, such as a rival. */
  interest?: { x: number; y: number; z: number } | undefined;
  /** Metres that the camera moves over to the right and half as much up, to see past the dragon's back. */
  aside = 0;
  /** 0..1: how far it steps back, so that something huge beside the dragon looks its size. */
  back = 0;
  private far = 0;
  private beside = 0;
  /** 0..1: how far it has risen to see something straight ahead over the dragon's back. */
  private over = 0;
  private lean = 0;
  private lift = 0;
  private readonly from = new THREE.Vector3();
  private readonly fromFacing = new THREE.Quaternion();
  private readonly fromFov: number;

  constructor(private readonly camera: THREE.PerspectiveCamera, private readonly rocks: Collider, start: Attitude, private readonly calm: boolean, private readonly shape = DRAGON_SHAPE) {
    this.reach = shape.distance;
    this.aim = new Aim(start.heading);
    this.from.copy(camera.position);
    this.fromFacing.copy(camera.quaternion);
    this.fromFov = camera.fov;
  }

  /** The wider view at speed makes the dragon look smaller, so the camera also moves in. at is the dragon as drawn this frame. impact is the hardest bump since the last frame, in m/s. */
  update(at: Attitude, s: FlightState, impact: number, water: (x: number, z: number) => number, time: number, dt: number): void {
    const { camera, shape } = this;
    const follow = (rate: number) => 1 - Math.exp(-rate * dt);
    const { aim } = this;
    aim.follow(at.heading, at.pitch, dt);
    this.roll += (at.bank * 0.38 - this.roll) * follow(2.4);
    const speed = THREE.MathUtils.smoothstep(s.airspeed, 18, 75);
    this.stretch += (speed - this.stretch) * follow(1.8);

    // Shake: a pull-out at speed rumbles, a collision jolts
    const strain = THREE.MathUtils.smoothstep(s.load, 2.35, 3.4) * THREE.MathUtils.smoothstep(s.airspeed, 32, 60);
    this.shake = Math.min(1, Math.max(this.shake * Math.exp(-4.5 * dt), strain * 0.6, impact > 3 ? impact / 30 : 0));

    // Swing round so that dragon and rival both stay in view, as far as that goes without losing the way ahead
    let lean = 0, lift = 0, over = 0;
    if (this.interest) {
      const x = this.interest.x - at.x, y = this.interest.y - at.y, z = this.interest.z - at.z, flat = Math.hypot(x, z);
      lean = THREE.MathUtils.clamp(wrap(Math.atan2(x, z) - aim.heading) * 0.6, -0.75, 0.75) * THREE.MathUtils.smoothstep(flat, 8, 30);
      lift = THREE.MathUtils.clamp(Math.atan2(y, Math.max(flat, 20)) * 0.45, -0.35, 0.35);
      const off = Math.hypot(wrap(Math.atan2(x, z) - aim.heading - this.lean), Math.atan2(y, Math.max(flat, 1)) - aim.pitch - this.lift);
      over = THREE.MathUtils.smoothstep(off, 0.42, 0.16) * THREE.MathUtils.smoothstep(flat, 14, 40);
    }
    this.lean += (lean - this.lean) * follow(2.6);
    this.lift += (lift - this.lift) * follow(2.6);
    this.over += (over - this.over) * follow(2);
    const heading = aim.heading + this.lean, pitch = aim.pitch + this.lift;
    const level = Math.cos(pitch);
    back.set(-Math.sin(heading) * level, -Math.sin(pitch), -Math.cos(heading) * level);
    focus.set(at.x, at.y, at.z);
    this.far += (this.back - this.far) * follow(1.4);
    goal.copy(focus).addScaledVector(back, shape.distance * (1 - this.stretch * 0.31) * (1 + 0.75 * this.far));
    this.beside += (this.aside - this.beside) * follow(2.2);
    goal.x -= Math.cos(heading) * this.beside;
    goal.z += Math.sin(heading) * this.beside;
    goal.y += shape.height + Math.abs(this.beside) * 0.5;
    rise.set(-Math.sin(heading) * Math.sin(pitch), level, -Math.cos(heading) * Math.sin(pitch)).multiplyScalar(this.over);
    // Only where it stands: were it to look elsewhere as well, the mouse would feel late
    goal.addScaledVector(rise, 3.4);
    goal.y = Math.max(goal.y, water(goal.x, goal.z) + shape.radius + 0.4);

    // Pull in at once when rock is in the way, and ease back out
    const full = goal.distanceTo(focus);
    const free = this.rocks.sweep(focus, goal, shape.radius) * full;
    this.reach = Math.min(free, this.reach + (full - this.reach) * follow(1.6));
    eye.copy(focus).lerp(goal, this.reach / full);

    // Look past the dragon, so it sits a little below the middle of the picture
    goal.copy(focus).addScaledVector(back, -14).y += 1.6;
    goal.x -= Math.cos(heading) * this.beside * 0.35;
    goal.z += Math.sin(heading) * this.beside * 0.35;
    facing.setFromRotationMatrix(matrix.lookAt(eye, goal, THREE.Object3D.DEFAULT_UP));
    const tremble = this.calm ? 0 : this.shake;
    facing.multiply(twist.setFromAxisAngle(FORWARD, -this.roll + tremble * 0.018 * Math.sin(time * 41)));
    if (tremble > 0.001) {
      const swing = tremble * 0.012;
      facing.multiply(twist.set(swing * Math.sin(time * 53), swing * Math.sin(time * 47 + 2), 0, 1).normalize());
    }

    this.age += dt;
    const arrived = THREE.MathUtils.smootherstep(this.age, 0, shape.arrive);
    let fov = THREE.MathUtils.lerp(FOV.slow, this.calm ? 64 : FOV.fast, this.stretch);
    if (arrived < 1) {
      eye.lerpVectors(this.from, eye, arrived);
      // The straight way there may lead through a rock
      if (eye.distanceTo(focus) < 40) eye.lerpVectors(focus, eye, this.rocks.sweep(focus, eye, shape.radius));
      facing.slerpQuaternions(this.fromFacing, facing, arrived);
      fov = THREE.MathUtils.lerp(this.fromFov, fov, arrived);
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
