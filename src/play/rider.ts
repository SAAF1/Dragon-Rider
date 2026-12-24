import * as THREE from 'three/webgpu';
import type { Figure } from '../characters/figure';
import type { Dragon } from '../dragon/dragon';

const seat = new THREE.Vector3(), turn = new THREE.Quaternion(), tip = new THREE.Quaternion(), angles = new THREE.Euler();

/** Kael in the saddle: sits where the dragon's back is, and leans into what it does. */
export class Rider {
  private lean = 0;
  private fold = 0;

  /** figure is Kael, who may also be on foot at other times. */
  constructor(readonly figure: Figure) {}

  hide(): void {
    this.figure.object.visible = false;
  }

  /** Call after the dragon has been posed. bank in radians, tuck 0 to 1. */
  update(dragon: Dragon, bank: number, tuck: number, dt: number, camera: THREE.Camera): void {
    const { figure } = this, { object } = figure;
    object.visible = true;
    const ease = 1 - Math.exp(-5 * dt);
    this.lean += (THREE.MathUtils.clamp(bank / 0.9, -1, 1) - this.lean) * ease;
    this.fold += (tuck - this.fold) * ease;
    figure.play(this.fold > 0.45 ? 'ride_crouch' : this.lean < -0.4 ? 'ride_lean_left' : this.lean > 0.4 ? 'ride_lean_right' : 'ride', { fade: 0.45 });
    const saddle = dragon.socket('socket_saddle');
    dragon.object.updateMatrixWorld(true);
    if (saddle) saddle.getWorldPosition(seat);
    else seat.copy(dragon.object.position);
    // Kael rides upright against the bank by a little, as anyone would
    turn.copy(dragon.object.quaternion).multiply(tip.setFromEuler(angles.set(0, 0, -this.lean * 0.12)));
    object.position.copy(seat);
    object.quaternion.copy(turn);
    figure.update(dt, camera);
  }
}
