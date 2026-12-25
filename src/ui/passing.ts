import * as THREE from 'three/webgpu';
import { Dragon } from '../dragon/dragon';
import { steadyMotion, type FlightMotion } from '../dragon/flight';

/**
 * The way across the picture behind the title, from under the rings on the right into the light on the left: metres to the right, up and ahead of
 * where the camera stands.
 */
const PATH = [[150, 26, 280], [66, 28, 178], [10, 32, 146], [-44, 41, 142], [-112, 58, 190], [-215, 92, 340]] as const;
const CAMERA = new THREE.Vector3(1120.9, 1262.3, -260), FACING = Math.PI + 0.21;
const WAY = new THREE.CatmullRomCurve3(PATH.map(([right, up, on]) => new THREE.Vector3(Math.sin(FACING) * on - Math.cos(FACING) * right, up, Math.cos(FACING) * on + Math.sin(FACING) * right).add(CAMERA)));
/** Metres per second, and seconds until they come by again. */
const PACE = 13, AGAIN = 80;
/** How far on they are when the title appears: in the middle of the picture. */
const AHEAD = 5;
/** Each one's place: seconds behind the first, metres to the side and up. */
const FLOCK = [{ late: 0, aside: 0, up: 0 }, { late: 1.9, aside: 13, up: 6 }] as const;

const at = new THREE.Vector3(), ahead = new THREE.Vector3();

/** Two wild dragons far out over the clouds. They share Vael's shapes and pictures, so nothing has to be fetched for them. */
export class Passing {
  readonly object = new THREE.Group();
  private readonly motions: FlightMotion[] = FLOCK.map(() => steadyMotion());
  private readonly long = WAY.getLength();
  private turn = 0;

  static async load(): Promise<Passing> {
    return new Passing(await Dragon.flock('vael', FLOCK.length));
  }

  private constructor(private readonly dragons: readonly Dragon[]) {
    this.object.add(...dragons.map((d) => d.object));
    this.object.visible = false;
  }

  update(camera: THREE.Camera, time: number, dt: number): void {
    this.object.visible = true;
    this.turn += dt;
    this.dragons.forEach((dragon, i) => {
      const { late, aside, up } = FLOCK[i]!, motion = this.motions[i]!;
      const gone = (((this.turn + AHEAD - late) % AGAIN) + AGAIN) % AGAIN, share = (gone * PACE) / this.long;
      dragon.object.visible = share < 1;
      if (share >= 1) return;
      WAY.getPointAt(share, at);
      WAY.getTangentAt(share, ahead);
      const heading = Math.atan2(ahead.x, ahead.z), bend = WAY.getTangentAt(Math.min(share + 0.03, 1)), turning = Math.atan2(bend.x, bend.z) - heading;
      const bank = THREE.MathUtils.clamp(-Math.atan2(Math.sin(turning), Math.cos(turning)) * 1.6, -0.5, 0.5);
      // A few strokes, and then they sail
      const effort = 0.12 + 0.6 * THREE.MathUtils.smoothstep(Math.sin(this.turn * 0.55 + i * 1.3), -0.1, 0.5);
      Object.assign(motion, { beat: motion.beat + dt * (0.45 + 0.75 * effort), effort, time: time + i * 7, speed: PACE, bank });
      at.x += Math.cos(heading) * aside;
      at.z -= Math.sin(heading) * aside;
      at.y += up + Math.sin(this.turn * 0.4 + i * 2) * 2.5;
      dragon.fly({ x: at.x, y: at.y, z: at.z, heading, pitch: Math.asin(THREE.MathUtils.clamp(ahead.y, -1, 1)), bank }, motion, dt);
      dragon.update(camera, time);
    });
  }

  leave(): void {
    this.object.visible = false;
  }
}
