import * as THREE from 'three/webgpu';
import { Actor, Gaze } from '../characters/actor';
import { Figure } from '../characters/figure';
import { Rider } from '../characters/rider';
import { Dragon } from '../dragon/dragon';
import type { Collider } from '../physics/collider';
import { Wingmate, type Course } from '../play/wingmate';
import { Hatchling } from './hatchling';

/**
 * The people and dragons of the Aether Ring. Fetched when the first scene that needs them comes near (Stage.prepare).
 * wings[0] is Astrid on her bronze Cinder-Blood; the others are cadets.
 */
export class Troupe {
  readonly object = new THREE.Group();
  /** Where each dragon in the air wants to go, set by the scene in every step. */
  readonly courses: (Course | undefined)[] = [];
  /** The Cinder-Bloods on the ground, in the order of wings. */
  readonly mounts: readonly Hatchling[];
  readonly kael: Gaze;

  static async load(solids: Collider, kael: THREE.Object3D): Promise<Troupe> {
    const [astrid, soren, dragons] = await Promise.all([Figure.load('astrid'), Figure.load('soren'), Dragon.flock('cinder_blood', 3)]);
    if (!astrid || !soren) throw new Error('No model of Astrid or Soren');
    // Cadets borrow a rider until they have models of their own: nobody sees their faces
    const riders = await Promise.all(dragons.map((dragon, i) => Rider.load(dragon, i === 2 ? 'soren' : 'astrid', ['saddle'])));
    return new Troupe(solids, astrid, soren, dragons, riders, kael);
  }

  readonly astrid: Actor;
  readonly soren: Actor;
  readonly wings: readonly Wingmate[];
  private readonly actors: readonly Actor[];

  private constructor(solids: Collider, astrid: Figure, soren: Figure, dragons: Dragon[], riders: (Rider | undefined)[], kael: THREE.Object3D) {
    const floor = (p: THREE.Vector3) => {
      const share = solids.sweep({ x: p.x, y: p.y + 1, z: p.z }, { x: p.x, y: p.y - 2, z: p.z }, 0.05);
      return share < 1 ? p.y + 1 - 3 * share - 0.05 : p.y;
    };
    this.actors = [this.astrid = new Actor(astrid, floor), this.soren = new Actor(soren, floor)];
    this.wings = dragons.map((dragon, i) => new Wingmate(dragon, riders[i], solids));
    this.mounts = dragons.map((dragon) => { dragon.finest = 1; return new Hatchling(dragon); });
    this.kael = new Gaze(kael);
    this.object.add(astrid.object, soren.object, ...dragons.map((d) => d.object));
  }

  /** Everyone off. */
  clear(): void {
    for (const actor of this.actors) actor.hide();
    for (const mount of this.mounts) mount.hide();
    for (const wing of this.wings) wing.land();
    this.courses.length = 0;
    this.kael.at = undefined;
  }

  /** Put a riderless Cinder-Blood on the ground. */
  stable(i: number, at: THREE.Vector3, heading: number): Hatchling {
    const { rider, dragon } = this.wings[i]!, mount = this.mounts[i]!;
    this.wings[i]!.land();
    if (rider) rider.object.visible = false;
    dragon.sharp();
    mount.put(at, heading, 1);
    return mount;
  }

  /** line: the key of the line being spoken. */
  update(dt: number, time: number, line: string | undefined): void {
    this.astrid.speaking = !!line?.endsWith('_astrid');
    this.soren.speaking = !!line?.endsWith('_soren');
    for (const actor of this.actors) actor.update(dt, time);
    for (const mount of this.mounts) mount.update(dt, time);
    this.wings.forEach((wing, i) => wing.update(this.courses[i], dt, time));
  }

  draw(camera: THREE.Camera, time: number): void {
    for (const { figure } of this.actors) if (figure.object.visible) figure.choose(camera);
    this.mounts.forEach((mount, i) => { if (!mount.shown) return; this.wings[i]!.dragon.update(camera, time); this.wings[i]!.rider?.update(camera); });
    for (const wing of this.wings) wing.draw(camera, time);
  }
}
