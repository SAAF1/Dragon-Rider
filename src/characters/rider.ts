import * as THREE from 'three/webgpu';
import type { Dragon, FlightAttitude } from '../dragon/dragon';
import type { FlightMotion } from '../dragon/flight';
import { Spring } from '../dragon/spring';
import { AIR } from '../light/worldField';
import { HERO_LAYER } from '../rendering/atmosphere';
import { loadAsset, pickLod } from '../world/assets';
import type { WorldPart } from '../world';
import { Figure } from './figure';
import { HAIR, SCARF, Windblown } from './windblown';

/**
 * Kael in the saddle on Vael, with the gear, or Astrid on Cinder-Blood.
 *
 *   const rider = await Rider.load(vael);        // undefined if the models are not there
 *   const astrid = await Rider.load(cinderBlood, 'astrid');
 *   parts.push(rider);                            // update(camera) picks levels of detail; Vael's own object carries everything
 *   vael.fly(drawn, motion, dt, spin);
 *   rider.fly(drawn, motion, dt, spin);           // right after it, with the same numbers
 *   rider.hit(push, strength);                    // with Vael's hit()
 *   rider.wear({ saddle: true, fin: false, winch: false });
 *
 * The faster they go, the lower she lies over Vael's neck. She leads the turns: her weight goes over before Vael rolls. Climbs and dives press her down or lift her out of the seat,
 * her hands and feet stay on the horn and in the stirrups, and her eyes stay close to level and look where the flight is going.
 */

const GEAR = { saddle: ['gear_saddle', 'socket_saddle'], fin: ['gear_tail_fin', 'socket_tail_fin'], winch: ['gear_winch', 'socket_winch'] } as const;
export type Gear = keyof typeof GEAR;
/** Who rides, in what. Loose hair and the scarf's end are Kael's. */
const RIDERS = {
  kael: { gear: GEAR, loose: true },
  astrid: { gear: { saddle: ['gear_saddle_cinder', 'socket_saddle'] }, loose: false },
} as const satisfies Record<string, { gear: Partial<Record<Gear, readonly [string, string]>>; loose: boolean }>;
export type RiderName = keyof typeof RIDERS;
/** Distance in metres where the gear's simpler model takes over, and where it is too small to see. */
const GEAR_LOD = [12, 220] as const;
/** Beyond this many metres her loose hair is thinner than a pixel. */
const LOOSE_UNTIL = 40;

const { clamp, degToRad } = THREE.MathUtils;
const [a, b, c, target, axis] = Array.from({ length: 5 }, () => new THREE.Vector3());
const [turn, parent, back] = Array.from({ length: 3 }, () => new THREE.Quaternion());
const angles = new THREE.Euler();

/** A limb of two bones whose end stays where it holds on. */
class Grip {
  private readonly held = new THREE.Vector3();
  private readonly facing = new THREE.Quaternion();
  constructor(private readonly root: THREE.Object3D, private readonly upper: THREE.Object3D, private readonly lower: THREE.Object3D, private readonly end: THREE.Object3D) {}

  /** Remember where the end is now, seen from the root. */
  take(): void {
    this.root.worldToLocal(this.end.getWorldPosition(this.held));
    this.facing.copy(this.root.getWorldQuaternion(turn).invert()).multiply(this.end.getWorldQuaternion(back));
  }

  /** Turn a bone by the rotation that carries one world direction onto another. */
  private swing(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3): void {
    turn.setFromUnitVectors(from.normalize(), to.normalize());
    bone.parent!.getWorldQuaternion(parent);
    back.copy(parent).invert();
    bone.quaternion.premultiply(back.multiply(turn).multiply(parent));
    bone.updateMatrixWorld(true);
  }

  hold(): void {
    const { root, upper, lower, end } = this;
    target.copy(this.held);
    root.localToWorld(target);
    upper.getWorldPosition(a);
    lower.getWorldPosition(b);
    end.getWorldPosition(c);
    const l1 = a.distanceTo(b), l2 = b.distanceTo(c), far = clamp(a.distanceTo(target), Math.abs(l1 - l2) * 1.05, (l1 + l2) * 0.998);
    // Open or close the middle joint until the length fits, in the plane it already bends in
    const now = b.clone().sub(a).negate().angleTo(c.clone().sub(b));
    const wanted = Math.acos(clamp((l1 * l1 + l2 * l2 - far * far) / (2 * l1 * l2), -1, 1));
    axis.crossVectors(b.clone().sub(a), c.clone().sub(b)).normalize();
    if (axis.lengthSq() > 0.5) {
      const reach = c.clone().sub(b);
      this.swing(lower, reach.clone(), reach.applyAxisAngle(axis, now - wanted));
      end.getWorldPosition(c);
    }
    this.swing(upper, c.sub(a), target.sub(a));
    end.parent!.getWorldQuaternion(parent).invert();
    end.quaternion.copy(parent.multiply(root.getWorldQuaternion(turn).multiply(this.facing)));
    end.updateMatrixWorld(true);
  }
}

/** How far she lies down over the neck, 0 to 1: a hand's width at an easy pace, flat against it in a dive, sitting up to brake. */
const low = (motion: FlightMotion) => clamp(0.18 + THREE.MathUtils.smoothstep(motion.speed, 14, 40) * 0.72 + motion.tuck * 0.5 - motion.flare * 0.8, 0, 1);

export class Rider implements WorldPart {
  /** Kael. She hangs on Vael's saddle, so this needs no place in the scene of its own. */
  readonly object: THREE.Object3D;
  private readonly gear = new Map<Gear, THREE.Object3D[]>();
  private readonly seat: THREE.Object3D;
  private readonly grips: Grip[];
  private readonly bones = new Map<string, THREE.Object3D>();
  /** Weight to the side (left is positive), how far she ducks, and how far the ride lifts, tips or twists her. */
  private readonly lean = new Spring(9, 0.8);
  private readonly duck = new Spring(5, 0.9);
  private readonly rise = new Spring(9, 0.45);
  private readonly tip = new Spring(8, 0.55);
  private readonly tilt = new Spring(8, 0.5);
  private readonly look = new Spring(8, 0.9);
  private readonly nod = new Spring(8, 0.9);
  private readonly loose: Windblown[];
  /** Head and shoulders, which hair and scarf cannot enter. */
  private readonly solid = [new THREE.Sphere(undefined, 0.105), new THREE.Sphere(undefined, 0.15)];
  private readonly air = new THREE.Vector3();
  private readonly was = new THREE.Vector3();
  private buffet = 0;
  private speed = 0;
  private fresh = true;

  static async load(dragon: Dragon, name: RiderName = 'kael'): Promise<Rider | undefined> {
    const figure = await Figure.load(name);
    if (!figure) return undefined;
    try {
      const gear = Object.entries(RIDERS[name].gear) as [Gear, readonly [string, string]][];
      const models = await Promise.all(gear.map(async ([kind, [file, socket]]) => ({ kind, file, socket, model: (await loadAsset(file)).scene.clone() })));
      return new Rider(dragon, figure, models, RIDERS[name].loose);
    } catch {
      return undefined;
    }
  }

  private constructor(private readonly dragon: Dragon, private readonly kael: Figure, models: { kind: Gear; file: string; socket: string; model: THREE.Group }[], loose: boolean) {
    models.forEach(({ kind, file, socket, model }) => {
      dragon.socket(socket)!.add(model);
      model.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        node.receiveShadow = true;
        // The other pieces lie close against Vael, whose own shadow covers theirs
        node.castShadow = kind === 'saddle' && node.name.endsWith('LOD0');
        node.layers.enable(HERO_LAYER);
      });
      this.gear.set(kind, [0, 1].map((level) => model.getObjectByName(`${file}_LOD${level}`)!));
      model.name = kind;
    });
    this.seat = dragon.socket('socket_seat')!;
    this.object = kael.object;
    this.seat.add(kael.object);
    kael.object.traverse((node) => { if ((node as THREE.Bone).isBone) this.bones.set(node.name, node); });
    const bone = (name: string) => this.bones.get(name)!;
    this.loose = loose ? [new Windblown(kael.object, bone('head'), HAIR), new Windblown(kael.object, bone('neck'), SCARF)] : [];
    kael.mix({ ride: 1 });
    kael.step(0);
    this.seat.updateWorldMatrix(true, true);
    this.grips = ['L', 'R'].flatMap((s) => [
      new Grip(this.seat, bone(`upper_arm_${s}`), bone(`forearm_${s}`), bone(`hand_${s}`)),
      new Grip(this.seat, bone(`thigh_${s}`), bone(`shin_${s}`), bone(`foot_${s}`)),
    ]);
    for (const grip of this.grips) grip.take();
  }

  /** Which gear Vael carries. Kael needs the saddle to sit on, so she comes and goes with it. */
  wear(choice: Partial<Record<Gear, boolean>>): void {
    for (const [kind, on] of Object.entries(choice) as [Gear, boolean][]) { const model = this.gear.get(kind)?.[0]?.parent; if (model) model.visible = on; }
  }

  /** Turn a bone about Kael's own axes, on top of what the clips do: x forwards, y to the left, z over to the right. */
  private bend(name: string, x: number, y: number, z: number): void {
    const bone = this.bones.get(name)!;
    turn.setFromEuler(angles.set(degToRad(x), degToRad(y), degToRad(z), 'YXZ'));
    this.object.getWorldQuaternion(parent).invert().multiply(bone.parent!.getWorldQuaternion(back));
    bone.quaternion.premultiply(back.copy(parent).invert().multiply(turn).multiply(parent));
    bone.updateMatrixWorld(true);
  }

  /** Follow the flight, with what Dragon.fly was given, right after it. */
  fly(at: FlightAttitude, motion: FlightMotion, dt: number, spin = 0): void {
    const { kael } = this, { bank, wishRoll, wishPitch } = motion;
    if (this.fresh) {
      this.fresh = false;
      this.speed = motion.speed;
      this.duck.settle(low(motion));
      this.was.set(at.x, at.y, at.z);
    }
    const gain = dt > 0 ? clamp((motion.speed - this.speed) / dt, -25, 25) : 0;
    this.speed = motion.speed;
    // Into the turn: first because she wants it, then because it carries her
    const lean = this.lean.toward(clamp(-wishRoll * 0.8 - motion.turnRate / 130 - bank / 210, -1, 1), dt);
    const duck = this.duck.toward(low(motion), dt);
    const side = Math.abs(lean), crouch = duck * (1 - side * 0.45);
    kael.mix({ ride: Math.max(1 - side - crouch, 0), ride_lean_left: Math.max(lean, 0), ride_lean_right: Math.max(-lean, 0), ride_crouch: crouch });
    kael.step(dt);

    // Lift presses her into the seat and weightlessness lets her rise from it, a moment after Vael; each downstroke is a small push
    const push = clamp(motion.load - 1, -1.6, 2.6) + Math.sin(motion.beat * Math.PI * 2 - 1.2) * 0.35 * motion.effort;
    const rise = this.rise.toward(-push, dt);
    const tip = this.tip.toward(clamp(-gain * 0.5 + push * 4.5 - motion.flare * 7, -14, 16), dt);
    const tilt = this.tilt.toward(clamp(motion.roll * 0.035, -9, 9), dt);
    // In the saddle her hips slide towards the inside of the turn
    this.object.position.set(lean * 0.045, clamp(rise * 0.028, -0.018, 0.055), 0);
    this.object.updateWorldMatrix(true, true);
    // The wind tugs at her shoulders, never twice alike
    this.buffet += dt * (2.2 + motion.speed * 0.16);
    const rough = Math.min(motion.speed / 40, 1.3), t = this.buffet;
    const shake = (Math.sin(t) + Math.sin(t * 2.3 + 1) * 0.6) * rough * 0.7, sway = (Math.sin(t * 0.71 + 2) + Math.sin(t * 1.9) * 0.5) * rough * 0.8;
    this.bend('spine_01', tip * 0.45 + crouch * crouch * 13, 0, -tilt * 0.5 - lean * 5);
    this.bend('spine_03', tip * 0.55 + shake, sway * 0.6 + lean * 6, -tilt * 0.5 + sway);

    // Eyes level and on the way ahead. A full roll takes the head along
    const upright = Math.cos(spin), leaning = lean * 26;
    const look = this.look.toward(clamp(-motion.turnRate * 0.45 - wishRoll * 22, -48, 48), dt);
    const nod = this.nod.toward(clamp(THREE.MathUtils.radToDeg(at.pitch) * 0.35 - wishPitch * 14 - motion.climbRate * 0.2, -28, 30), dt);
    const level = clamp(-bank * 0.42 + leaning * 0.6, -32, 32) * upright;
    this.bend('neck', nod * 0.35 - tip * 0.4, look * 0.4, level * 0.4);
    this.bend('head', nod * 0.65 - tip * 0.4, look * 0.6, level * 0.6);
    for (const grip of this.grips) grip.hold();
    if (dt > 0 && this.loose[0]?.object.visible) this.blow(at, motion, dt);
  }

  private blow(at: FlightAttitude, motion: FlightMotion, dt: number): void {
    const { air, was, solid } = this;
    air.set(was.x - at.x, was.y - at.y, was.z - at.z).divideScalar(dt);
    was.set(at.x, at.y, at.z);
    // Standing still while flying, or put somewhere else at once: go by the speed that the flight model gives
    if (air.length() < motion.speed * 0.5 || air.length() > motion.speed * 1.6 + 10) this.object.getWorldDirection(air).multiplyScalar(-motion.speed);
    air.x += AIR.wind.value.x;
    air.z += AIR.wind.value.y;
    // Vael's neck and her own body shield her from some of it, and the wings throw gusts back at her
    air.multiplyScalar(0.7);
    air.y += Math.sin(motion.beat * Math.PI * 2) * 3 * motion.effort;
    this.bones.get('head')!.getWorldPosition(solid[0]!.center).y += 0.09;
    this.bones.get('spine_03')!.getWorldPosition(solid[1]!.center);
    for (const part of this.loose) part.update(dt, air, solid);
  }

  /** A blow, as given to Dragon.hit: she is thrown the other way from Vael. */
  hit(push: THREE.Vector3, strength: number): void {
    this.tilt.speed += push.x * strength * 260;
    this.tip.speed -= (push.z + push.y * 0.4) * strength * 220;
    this.rise.speed += strength * 9;
  }

  update(camera: THREE.Camera): void {
    this.kael.choose(camera);
    const far = this.object.getWorldPosition(a).distanceTo(camera.position), level = pickLod(far, GEAR_LOD);
    for (const { object } of this.loose) object.visible = far < LOOSE_UNTIL;
    for (const levels of this.gear.values()) levels.forEach((node, i) => { node.visible = i === level; });
  }

  /** Where the light of the lantern on the winch comes from. */
  get lantern(): THREE.Object3D {
    return this.dragon.socket('socket_lantern_light') ?? this.dragon.socket('socket_lantern')!;
  }
}
