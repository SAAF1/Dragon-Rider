import * as THREE from 'three/webgpu';
import type { Vec3 } from '../physics/flightModel';
import { TUNING, type Tuning } from '../physics/flightModel';
import { lengthOf, type Act } from './acts';
import { Dragon, type FlightAttitude } from './dragon';
import { steadyMotion, type FlightMotion } from './flight';
import { Spring } from './spring';

/** How it flies, for Flyer: slow to turn, slow to climb, hard to stop. */
export const COLOSSAL: Tuning = { ...TUNING, thrust: 7.5, cruise: 24, bank: (38 * Math.PI) / 180, climb: TUNING.climb * 0.7 };
/** Wingbeats per second: gliding, and what hard work adds. */
const BEATS = { idle: 0.2, work: 0.21 };
/** How hot the fire inside is, 0..1. */
const HEAT = { rest: 0.24, angry: 0.5, roar: 0.85, breath: 1, slam: 0.72, tired: 0.1, calm: 0.03 };
/** When something comes of a move, in seconds of its own time: the breath burns from the first to the second, and the wings are down. */
export const FLAME = [0.55, 1.8] as const;
export const DOWN = 1.08;
/** Seconds of its own time until its tail comes across. */
export const LASH = 0.62;

const turned = new THREE.Vector3();

/**
 * Ignis-Maw, the boss of Act IV: a dragon with moves of its own and a fire inside that shows what it is about to do.
 *
 *   const maw = await IgnisMaw.load();
 *   maw.anger = 0.6;
 *   maw.roar();                      // or breathe(1) from its left to its right, or slam(): each says how many seconds it takes
 *   maw.fly(flyer.drawn, flyer.motion, dt);
 *   if (maw.blowing) flames.jet(maw, maw.mouth, maw.aim, carried, dt);
 *   if (maw.struck) ...              // true for the one frame in which the wings come down
 *   maw.tired = 1; maw.calm = 1;     // worn out, and at peace: the body follows within a few seconds
 */
export class IgnisMaw {
  /** 0 watchful, 1 mad with rage. */
  anger = 0;
  /** 0..1: worn out. It glides on hanging wings, panting, and its fire is nearly out. */
  tired = 0;
  /** 0..1: how the act ends. Its embers go dark, its eyes half close and its head bows. */
  calm = 0;
  /** Where its breath comes from and the way it blows, in the world. */
  readonly mouth: Vec3 = { x: 0, y: 0, z: 0 };
  readonly aim: Vec3 = { x: 0, y: 0, z: 1 };
  blowing = false;
  struck = false;
  private act?: Act | undefined;
  private since = 0;
  private pain = 0;
  private beat = 0;
  private readonly fire = new Spring(3.2, 1);
  private readonly motion: FlightMotion = steadyMotion();

  static async load(): Promise<IgnisMaw> {
    return new IgnisMaw(await Dragon.load('ignis_maw'));
  }

  constructor(readonly dragon: Dragon) {
    this.fire.settle(HEAT.rest);
  }

  get object(): THREE.Object3D { return this.dragon.object; }
  /** Whether a move is under way. */
  get busy(): boolean { return !!this.act; }
  /** How hot it burns, 0..1. */
  get heat(): number { return this.dragon.hearth.heat; }

  private begin(act: Act): number {
    this.act = act;
    this.since = 0;
    this.dragon.act(act);
    return lengthOf(act) * this.dragon.weight;
  }

  roar(): number { return this.begin('bellow'); }
  /** side 1 rakes from its left to its right, -1 the other way. */
  breathe(side: 1 | -1 = 1): number { return this.begin(side > 0 ? 'sweep_left' : 'sweep_right'); }
  slam(): number { return this.begin('slam'); }

  /** Be struck: push is the way the blow drives the body, about its own axes and 1 long. A hard blow ends its move. */
  hurt(push: THREE.Vector3, strength: number): void {
    this.pain = Math.min(1, this.pain + strength);
    // So much weight takes little notice of small things
    if (strength > 0.5) this.act = undefined;
    if (strength > 0.5 || !this.act) this.dragon.hit(push, strength * 0.75);
  }

  /** The seconds of its own time since its move began. */
  private get at(): number { return this.since / this.dragon.weight; }

  fly(at: FlightAttitude, motion: FlightMotion, dt: number, spin = 0): void {
    const { dragon, fire } = this, before = this.at;
    this.since += dt;
    if (this.act && this.at >= lengthOf(this.act)) this.act = undefined;
    const sweeping = this.act === 'sweep_left' || this.act === 'sweep_right';
    this.blowing = sweeping && this.at > FLAME[0] && this.at < FLAME[1];
    this.struck = this.act === 'slam' && before < DOWN && this.at >= DOWN;

    const { mix, calm, tired } = { mix: THREE.MathUtils.lerp, calm: this.calm, tired: this.tired };
    let hot = mix(HEAT.rest, HEAT.angry, this.anger);
    hot = mix(mix(hot, HEAT.tired, tired), HEAT.calm, calm);
    if (sweeping) hot = HEAT.breath;
    else if (this.act === 'bellow') hot = Math.max(hot, HEAT.roar);
    else if (this.act === 'slam') hot = Math.max(hot, HEAT.slam);
    this.pain *= Math.exp(-1.6 * dt);
    // It flares up fast and dies down slowly, as coals do
    dragon.hearth.heat = THREE.MathUtils.clamp(fire.toward(hot, dt, hot > fire.value ? 4.2 : 1.1) + this.pain * 0.35, 0, 1);

    dragon.mood.tired = tired;
    dragon.mood.calm = calm;
    dragon.gaze.anger = Math.max(this.anger * (1 - calm), this.pain) * (1 - tired * 0.6);
    dragon.gaze.droop = Math.max(0.3 * tired, 0.42 * calm, this.act === 'bellow' ? 0.18 : 0);

    // Great wings beat slowly, whatever the flight model says
    const { effort } = motion;
    this.beat += (BEATS.idle + BEATS.work * effort) * (1 - 0.25 * tired) * dt;
    Object.assign(this.motion, motion);
    this.motion.beat = this.beat;
    dragon.fly(at, this.motion, dt, spin);
    dragon.object.updateMatrixWorld(true);
    dragon.socket('socket_breath_origin')?.getWorldPosition(turned);
    Object.assign(this.mouth, { x: turned.x, y: turned.y, z: turned.z });
    dragon.ahead('head', turned);
    Object.assign(this.aim, { x: turned.x, y: turned.y, z: turned.z });
  }

  hide(): void { this.dragon.hide(); }
  update(camera: THREE.Camera, time: number): void { this.dragon.update(camera, time); }
}
