import * as THREE from 'three/webgpu';
import type { Collider } from '../physics/collider';

type Moving<T> = T | ((t: number) => T);
/** One film shot. Everything may move with t, the seconds since it began. */
export interface Shot {
  from: Moving<THREE.Vector3>;
  at: Moving<THREE.Vector3>;
  /** Degrees. 28 to 35 for faces. */
  fov?: Moving<number>;
  /** Seconds to travel there from the last picture. 0 cuts. */
  ease?: number;
  /** How lively the hand is that holds the camera: 0 a rock, 1 a careful hand, 3 a scramble. */
  hand?: number;
  /** How closely it keeps up with what it looks at, per second. Slower lets a flyer run ahead in the picture. Exact without it. */
  lag?: number;
  /** Radians that the horizon leans. */
  roll?: Moving<number>;
  /** For shots that travel through the world: the camera comes closer where rock would stand in front of it. */
  rocks?: Collider;
}

const now = <T>(value: Moving<T>, t: number): T => (typeof value === 'function' ? (value as (t: number) => T)(t) : value);
const matrix = new THREE.Matrix4(), twist = new THREE.Quaternion(), FORWARD = new THREE.Vector3(0, 0, 1);
const wander = (t: number, seed: number) => Math.sin(t * 0.83 + seed) * 0.5 + Math.sin(t * 1.71 + seed * 2.3) * 0.3 + Math.sin(t * 3.9 + seed * 5.1) * 0.12;

/**
 * Takes the camera away from the game for a shot, and hands it back.
 *
 *   director.show({ from, at, fov: 32 });     // a cut
 *   director.release(1.5);                    // back to the player's own view, over some seconds
 *   if (director.update(camera, dt)) picture.restart();   // after the game has moved its camera; true after a cut
 */
export class Director {
  private shot?: Shot | undefined;
  private t = 0;
  private clock = 0;
  private share = 1;
  private cut = false;
  /** The picture that the present shot travels away from. */
  private readonly past = { eye: new THREE.Vector3(), facing: new THREE.Quaternion(), fov: 60 };
  private readonly last = { eye: new THREE.Vector3(), facing: new THREE.Quaternion(), fov: 60 };
  private readonly eye = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly facing = new THREE.Quaternion();
  private long = 0;

  get showing(): boolean {
    return !!this.shot;
  }

  show(shot: Shot): void {
    this.begin(shot.ease ?? 0);
    this.shot = shot;
    this.t = 0;
    this.look.copy(now(shot.at, 0));
  }

  /** Give the camera back to the game over some seconds. */
  release(seconds = 0): void {
    if (!this.shot) return;
    this.begin(seconds);
    this.shot = undefined;
  }

  /** Let go at once, without a cut, when the stage is cleared. */
  drop(): void {
    this.shot = undefined;
    this.share = 1;
    this.long = 0;
    this.cut = false;
  }

  private begin(seconds: number): void {
    this.past.eye.copy(this.last.eye); this.past.facing.copy(this.last.facing); this.past.fov = this.last.fov;
    this.long = seconds;
    this.share = seconds > 0 ? 0 : 1;
    this.cut ||= seconds === 0;
  }

  /** calm: hold the camera still for players who asked for less motion. */
  update(camera: THREE.PerspectiveCamera, dt: number, calm = false): boolean {
    const { shot, past, last, eye, look, facing } = this;
    this.clock += dt;
    this.t += dt;
    if (this.share < 1) this.share = Math.min(1, this.share + dt / this.long);
    let fov = camera.fov;
    if (shot) {
      const { t } = this, at = now(shot.at, t);
      eye.copy(now(shot.from, t));
      if (shot.lag) look.lerp(at, 1 - Math.exp(-shot.lag * dt));
      else look.copy(at);
      if (shot.rocks) eye.lerpVectors(look, eye, shot.rocks.sweep(look, eye, 0.6));
      facing.setFromRotationMatrix(matrix.lookAt(eye, look, THREE.Object3D.DEFAULT_UP));
      fov = now(shot.fov ?? 40, t);
      const hand = calm ? 0 : (shot.hand ?? 0.6) * 0.0032 * (fov / 40);
      facing.multiply(twist.set(wander(this.clock, 1) * hand, wander(this.clock, 7) * hand, wander(this.clock * 0.7, 3) * hand * 0.5, 1).normalize());
      if (shot.roll) facing.multiply(twist.setFromAxisAngle(FORWARD, now(shot.roll, t)));
    } else {
      // The game's camera sets its own place and angle of view in every step
      eye.copy(camera.position); facing.copy(camera.quaternion);
    }
    if (this.share < 1) {
      const k = THREE.MathUtils.smootherstep(this.share, 0, 1);
      eye.lerpVectors(past.eye, eye, k);
      facing.slerpQuaternions(past.facing, twist.copy(facing), k);
      fov = THREE.MathUtils.lerp(past.fov, fov, k);
    }
    last.eye.copy(eye); last.facing.copy(facing); last.fov = fov;
    if (shot || this.share < 1 || fov !== camera.fov) {
      camera.position.copy(eye);
      camera.quaternion.copy(facing);
      camera.fov = fov;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    }
    const { cut } = this;
    this.cut = false;
    return cut;
  }
}
