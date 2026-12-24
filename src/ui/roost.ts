import * as THREE from 'three/webgpu';
import type { Gear, Rider } from '../characters/rider';
import type { Dragon } from '../dragon/dragon';
import { MOODS, type Mood } from '../light/moods';
import type { Atmosphere } from '../rendering/atmosphere';
import type { Picture } from '../rendering/picture';
import { AIR } from '../light/worldField';
import { Hatchling } from '../story/hatchling';
import type { Passing } from './passing';

/** Dawn over the arches, for the title and the roost. */
const DAWN: Mood = { ...MOODS.arches_golden, height: 7, cover: 0.42, veil: 0.05, mist: 0.0001, key: 0.05 };

/** Where the camera comes from as the mist clears, seen from where it will stand. */
const START = new THREE.Vector3(1.6, 0.75, 3.4);

/** Things to look at closely: the whole of Vael, or one piece of gear. */
export type RoostLook = 'title' | 'roost' | Gear;
interface RoostView { eye: THREE.Vector3; at: THREE.Vector3; fov: number }

/** Vael at rest on a ledge in the open sky: what lies behind the title and the roost screens. */
export class Roost {
  /** The ledge at the eastern foot of the great arch, with the Aether Ring behind it. */
  private readonly spot = new THREE.Vector3(1121.8, 1261.2, -268.6);
  /** Which way Vael faces, and where the sun stands. */
  private readonly heading = Math.PI + 1.7;
  private readonly sun = Math.PI + 0.7;
  private readonly views: Record<RoostLook, RoostView> = {
    title: { eye: new THREE.Vector3(-0.9, 1.15, 8.7), at: new THREE.Vector3(-2.2, 2.75, 0), fov: 45 },
    roost: { eye: new THREE.Vector3(-1.4, 2.3, 5.6), at: new THREE.Vector3(-2.5, 1.9, 0), fov: 42 },
    saddle: { eye: new THREE.Vector3(1.5, 4.1, 2.5), at: new THREE.Vector3(-2, 1.6, 0.5), fov: 38 },
    fin: { eye: new THREE.Vector3(6.4, 2.7, 0.7), at: new THREE.Vector3(2.5, 1.2, -0.7), fov: 37 },
    winch: { eye: new THREE.Vector3(1.5, 3.8, 2.6), at: new THREE.Vector3(-1.9, 1.6, 0.4), fov: 38 },
  };
  private readonly vael: Hatchling;
  private readonly eye = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly gaze = new THREE.Vector3();
  private readonly chest: THREE.Object3D[];
  private fov = 46;
  private now: RoostLook = 'title';
  private mind = 0;
  /** When the title appeared, by the world's clock. */
  private since = -1;
  worn: Partial<Record<Gear, boolean>> = {};
  active = false;

  constructor(private readonly parts: { dragon: Dragon; rider: Rider | undefined; camera: THREE.PerspectiveCamera; atmosphere: Atmosphere; picture: Picture; passing?: Passing }) {
    this.vael = new Hatchling(parts.dragon);
    this.chest = ['spine_02', 'spine_03'].flatMap((name) => parts.dragon.socket(name) ?? []);
  }

  /** Where Vael leaps off into free flight: over the edge and into the picture of the title, towards the open sky below the Ring. */
  get launch(): { at: THREE.Vector3; heading: number } {
    return { at: this.spot.clone().add(new THREE.Vector3(0, 6, -8)), heading: Math.PI };
  }

  enter(): void {
    const { atmosphere, picture } = this.parts;
    this.active = true;
    this.vael.put(this.spot, this.heading, 1);
    atmosphere.follow(DAWN, this.sun);
    atmosphere.light.become(DAWN, true);
    AIR.settle(DAWN);
    picture.restart();
    this.wear({});
    this.look('title', true);
    this.update(0, 0, true);
    // It begins a little way back and higher up
    this.since = -1;
    this.eye.add(START);
  }

  leave(): void {
    if (!this.active) return;
    this.active = false;
    this.parts.passing?.leave();
    this.vael.wants.mantle = 0;
    for (const bone of this.chest) bone.scale.setScalar(1);
    this.vael.hide();
    const { rider } = this.parts;
    if (!rider) return;
    rider.object.visible = true;
    rider.wear({ saddle: true, fin: true, winch: true });
  }

  /** What hangs on Vael. Kael is not in the saddle here. */
  wear(gear: Partial<Record<Gear, boolean>>): void {
    this.worn = gear;
    const { rider } = this.parts;
    if (!rider) return;
    rider.object.visible = false;
    rider.wear({ saddle: false, fin: false, winch: false, ...this.worn });
  }

  /** Turn the camera to something. It glides there, or cuts. */
  look(what: RoostLook, cut = false): void {
    this.now = what;
    if (!cut) return;
    const { eye, at, fov } = this.views[what];
    this.eye.copy(eye);
    this.at.copy(at);
    this.fov = fov;
  }

  /** How far the wings are raised. They go up as the mist clears, for that is how one should first see Vael, and come down to rest now and then. */
  private raised(time: number): number {
    const turn = (time - this.since) % 46, { smoothstep } = THREE.MathUtils;
    return smoothstep(turn, 0.4, 3.2) * (1 - smoothstep(turn, 32, 35.5));
  }

  /** calm: the camera holds still. */
  update(dt: number, time: number, calm: boolean): void {
    if (this.since < 0) this.since = time;
    const { camera, rider, passing } = this.parts, { eye, at, fov } = this.views[this.now];
    // The first seconds of the title are one slow move towards Vael
    const ease = calm ? 1 : 1 - Math.exp(-(this.now === 'title' && time - this.since < 9 ? 0.45 : 2.2) * dt);
    if (this.now === 'title') passing?.update(camera, time, dt);
    else passing?.leave();
    this.eye.lerp(eye, ease);
    this.at.lerp(at, ease);
    this.fov += (fov - this.fov) * ease;
    const sway = calm ? 0 : 1;
    camera.position.copy(this.spot).add(this.eye);
    camera.position.x += Math.sin(time * 0.11) * 0.55 * sway;
    camera.position.y += Math.sin(time * 0.083 + 1) * 0.16 * sway;
    camera.position.z += Math.sin(time * 0.067 + 2) * 0.35 * sway;
    if (Math.abs(camera.fov - this.fov) > 0.01) {
      camera.fov = this.fov;
      camera.updateProjectionMatrix();
    }
    camera.lookAt(this.gaze.copy(this.spot).add(this.at));
    camera.updateMatrixWorld();

    // Vael looks out at the sky, now and then at whoever is watching, and shakes the wings loose in the wind
    const { vael, spot } = this, turn = time % 23, watching = turn > 15 && turn < 20;
    this.mind += dt;
    if (watching) {
      // Only the head turns: a body that turns as well would hide the wings behind each other
      const off = Math.atan2(camera.position.x - spot.x, camera.position.z - spot.z) - this.heading, turned = this.heading + THREE.MathUtils.clamp(Math.atan2(Math.sin(off), Math.cos(off)), -0.49, 0.49);
      this.gaze.set(spot.x + Math.sin(turned) * 9, camera.position.y + 0.6, spot.z + Math.cos(turned) * 9);
    }
    else this.gaze.set(spot.x + Math.sin(this.heading + Math.sin(time * 0.21) * 0.5) * 60, spot.y + 6 + Math.sin(time * 0.13) * 9, spot.z + Math.cos(this.heading + Math.sin(time * 0.21) * 0.5) * 60);
    vael.watch = this.gaze;
    vael.wants.tilt = turn > 16.5 && turn < 19 ? 0.7 : 0;
    vael.wants.mantle = this.now === 'title' ? (calm ? 1 : this.raised(time)) : 0;
    vael.wants.flutter = this.now !== 'title' && turn > 8 && turn < 9.6 ? 0.5 : 0.04 + 0.04 * Math.sin(time * 1.7);
    vael.update(dt, time);
    const breath = Math.sin(time * 1.35);
    this.chest.forEach((bone, i) => bone.scale.set(1 + 0.022 * breath * (i ? 0.6 : 1), 1, 1 + 0.028 * breath * (i ? 0.6 : 1)));
    rider?.update(camera);
  }
}
