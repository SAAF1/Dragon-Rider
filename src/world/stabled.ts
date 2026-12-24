import * as THREE from 'three/webgpu';
import { Dragon } from '../dragon/dragon';
import type { Turns } from '../dragon/flight';

/** Metres from which the dragons are fetched, are drawn, and are drawn a little finer. */
const FETCH = 350, SHOWN = 170, NEAR = 38;
/** How close somebody has to come before the one that is awake looks at them. */
const NOTICES = 16;
/** How far the belly comes down when a dragon lies, for a scout. */
const DROP = 0.9;
/** Degrees by which each part of a sleeper's neck bends down, until the chin lies in the straw. */
const DOWN = [23, 19, 11, 4];

/** Scenes with dragons of their own can send these away for as long as they need the room. */
export const STABLE = { empty: false };

/** One bed: where its middle is, and where the dragon in it faces. */
export interface Bed { at: THREE.Vector3; heading: number; asleep: boolean }

/** Bonded dragons at rest in their stalls. They are only fetched when somebody comes near, and never drawn at their finest. */
export class Stabled extends THREE.Group {
  private dragons: Dragon[] = [];
  private asked = false;
  private readonly turns: Turns = {};
  private readonly looks: { y: number; x: number }[];
  private readonly middle = new THREE.Vector3();
  private last = -1;

  constructor(private readonly beds: readonly Bed[]) {
    super();
    this.looks = beds.map(() => ({ y: 0, x: 0 }));
    // Nobody walks through them. The bodies hardly move, so a plain round shape does, there from the start
    const body = new THREE.SphereGeometry(1, 12, 8);
    for (const { at, heading } of beds) {
      this.middle.addScaledVector(at, 1 / beds.length);
      const solid = new THREE.Mesh(body);
      solid.position.copy(at).setY(at.y + 0.5);
      solid.rotation.y = heading;
      solid.scale.set(0.85, 0.95, 2);
      solid.visible = false;
      solid.userData.solid = true;
      this.add(solid);
    }
  }

  update(camera: THREE.Camera, time: number): void {
    const far = camera.position.distanceTo(this.middle), dt = this.last < 0 ? 0 : THREE.MathUtils.clamp(time - this.last, 0, 0.25);
    this.last = time;
    if (far < FETCH && !this.asked) {
      this.asked = true;
      void Dragon.flock('cinder_blood', this.beds.length).then((dragons) => { this.dragons = dragons; this.add(...dragons.map((d) => d.object)); });
    }
    this.visible = far < SHOWN && !STABLE.empty;
    if (!this.visible) return;
    this.dragons.forEach((dragon, i) => {
      dragon.finest = far < NEAR ? 1 : 2;
      this.lie(dragon, i, camera.position, time, dt);
      dragon.update(camera, time);
    });
  }

  private lie(dragon: Dragon, i: number, eye: THREE.Vector3, time: number, dt: number): void {
    const { at, heading, asleep } = this.beds[i]!, { turns } = this, look = this.looks[i]!;
    const dx = eye.x - at.x, dz = eye.z - at.z, away = Math.hypot(dx, dz), seen = !asleep && away < NOTICES;
    // Without anybody to look at it gazes slowly about
    const round = Math.atan2(Math.sin(Math.atan2(dx, dz) - heading), Math.cos(Math.atan2(dx, dz) - heading));
    const wantY = asleep ? 0 : seen ? THREE.MathUtils.clamp(round * 57.3, -75, 75) : 24 * Math.sin(time * 0.17) + 14 * Math.sin(time * 0.41);
    const wantX = seen ? THREE.MathUtils.clamp(Math.atan2(eye.y - at.y - 1.6, away) * 57.3, -20, 30) : 0;
    const follow = 1 - Math.exp(-2.2 * dt);
    look.y += (wantY - look.y) * follow;
    look.x += (wantX - look.x) * follow;
    const set = (name: string, x: number, y: number, z: number) => { turns[name] = [x, y, z]; };
    const pair = (name: string, x: number, y: number, z: number) => { set(`${name}_L`, x, y, z); set(`${name}_R`, x, -y, -z); };
    const breath = Math.sin(time * (asleep ? 1.1 : 1.7) + i * 2);
    set('jaw', -3.5, 0, 0);
    set('spine_02', breath * 0.8, 0, 0);
    set('spine_04', -breath * 0.6, 0, 0);
    for (let n = 1; n <= 4; n++) set(`neck_0${n}`, asleep ? DOWN[n - 1]! + breath * 0.3 : -look.x * 0.13 - 7 + breath * 0.6, asleep ? 24 : look.y * 0.16, 0);
    set('head', asleep ? -30 : -look.x * 0.3 + 20, asleep ? 22 : look.y * 0.34, 0);
    // The tail lies round the body, and its tip never keeps quite still
    for (let n = 1; n <= 8; n++) set(`tail_0${n}`, n < 3 ? 6 : -4, -21 + (n > 5 && !asleep ? 7 * Math.sin(time * 0.9 + n * 0.5) : 0), 0);
    pair('wing_shoulder', 0, 58, 4 + breath * 0.8);
    pair('wing_elbow', 0, -118, -6);
    pair('wing_wrist', 0, 140, -5);
    for (let n = 1; n <= 5; n++) pair(`wing_finger_${n}`, 0, (3 - n) * 13, -1);
    for (const side of ['L', 'R']) {
      set(`leg_front_${side}`, 44, 0, 0);
      set(`leg_front_lower_${side}`, -86, 0, 0);
      set(`leg_front_foot_${side}`, 42, 0, 0);
      set(`leg_rear_${side}`, -40, 0, 0);
      set(`leg_rear_lower_${side}`, 76, 0, 0);
      set(`leg_rear_hock_${side}`, -48, 0, 0);
      set(`leg_rear_foot_${side}`, 12, 0, 0);
    }
    dragon.stand(this.at(at), heading, turns, 1, 1, dt);
    const blink = (time + i * 1.7) % 4.6;
    dragon.blink(asleep ? 1 : blink < 0.18 ? Math.sin((blink / 0.18) * Math.PI) : 0.12);
  }

  private readonly spot = new THREE.Vector3();
  private at(bed: THREE.Vector3): THREE.Vector3 {
    return this.spot.copy(bed).setY(bed.y - DROP);
  }
}
