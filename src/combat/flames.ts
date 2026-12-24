import * as THREE from 'three/webgpu';
import {
  atan, cameraPosition, cameraViewMatrix, clamp, float, instancedBufferAttribute, length, max, mix, mx_noise_float, normalize, positionWorld, pow, smoothstep, uniform, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { FIRES } from '../light/fires';
import { LIGHT } from '../light/surroundings';
import type { Vec3 } from '../physics/flightModel';

type Node3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;
const PUFFS = 900;
/** Brightness of the hottest flame, on the scale of the sun's light. */
const FIERCE = 6.8;
export const AMBER = new THREE.Color(1, 0.4, 0.1), AZURE = new THREE.Color(0.2, 0.5, 1);

/** How a puff starts out. heat: 1 white-hot, 0 plain vapour, and 3 more for Tempest-Fire, which burns blue. drag: how soon the air stops it, per second. */
export interface Puff { size: number; heat: number; life: number; drag: number }
const JET: Puff = { size: 4.2, heat: 1, life: 1.15, drag: 1.35 };
const SPARK: Puff = { size: 0.16, heat: 1.2, life: 1.5, drag: 1.1 };
const THROAT: Puff = { size: 1.35, heat: 1, life: 0.34, drag: 2 };
const TRAIL: Puff = { size: 1.5, heat: 0.95, life: 0.42, drag: 2.2 };
const BLAST: Puff = { size: 3.6, heat: 1, life: 0.8, drag: 3.2 };
const BOLT_SPARK: Puff = { size: 0.13, heat: 4.3, life: 0.7, drag: 2.4 };
const PLASMA: Puff = { size: 2.6, heat: 3.85, life: 0.34, drag: 3 };
const SEAR: Puff = { size: 4.6, heat: 3.9, life: 0.5, drag: 3.4 };
const HEARTH: Puff = { size: 3.4, heat: 0.95, life: 1.5, drag: 0.9 };
const CINDER: Puff = { size: 0.03, heat: 1.2, life: 0.9, drag: 1.4 };
const LICK: Puff = { size: 0.3, heat: 0.92, life: 0.42, drag: 2.6 };
const VAPOUR: Puff = { size: 4.4, heat: 0, life: 1.1, drag: 2.6 };

const v = new THREE.Vector3(), w = new THREE.Vector3(), tip = new THREE.Vector3();
const off = () => (Math.random() - 0.5) * 2;

/** All the fire of a fight in one draw: jets, bolts, bursts, sparks, and the smoke and vapour that they leave. */
export class Flames {
  readonly object: THREE.Sprite;
  private readonly time = uniform(0);
  private readonly from = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4).fill(-1e4), 4);
  private readonly speed = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4);
  private readonly look = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4).fill(1), 4);
  private next = 0;
  private readonly owed = new Map<object, number>();
  /** The one light that all this fire shares. */
  private blaze = 0;
  private lit = 0;
  private readonly tint = AMBER.clone();

  /** storm: the blue-white fire of a Tempest-Vein. */
  constructor(private readonly storm = false) {
    const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
    // Fire adds its light, and hides some of the fire behind it, or a thick flame would be nothing but white
    Object.assign(material, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, premultipliedAlpha: false });
    const from = instancedBufferAttribute<'vec4'>(this.from, 'vec4'), speed = instancedBufferAttribute<'vec4'>(this.speed, 'vec4'), look = instancedBufferAttribute<'vec4'>(this.look, 'vec4');
    const [life, drag, seed] = [look.y, look.z, look.w], cooled = smoothstep(1.6, 2.4, look.x), heat = look.x.sub(cooled.mul(3)), cold = storm ? float(1) : cooled;
    const age = this.time.sub(from.w), share = clamp(age.div(life), 0, 1);
    const slowed = age.mul(drag).negate().exp().oneMinus().div(drag), now = age.mul(drag).negate().exp();
    const place = from.xyz.add(speed.xyz.mul(slowed));
    // It rolls and rises more the longer it has burnt
    const roll = vec3(mx_noise_float(place.mul(0.16).add(seed)), mx_noise_float(place.mul(0.16).add(seed.mul(1.7)).add(9)), mx_noise_float(place.mul(0.16).add(seed.mul(2.3)).add(21)));
    material.positionNode = place.add(roll.mul(share.mul(share)).mul(speed.w).mul(1.5)).add(vec3(0, age.mul(age).mul(2.4).mul(heat), 0));
    // Tongues point the way they fly
    const flying = cameraViewMatrix.mul(vec4(speed.xyz.mul(now), 0)).xy;
    const pace = length(flying);
    material.rotationNode = atan(flying.y, flying.x) as unknown as THREE.Node<'float'>;
    const grown = speed.w.mul(mix(float(0.22), float(1), pow(share, 0.6)));
    material.scaleNode = vec2(grown.mul(pace.mul(0.022).min(1.4).add(1)), grown);

    const at = uv().sub(0.5).mul(2), core = varying(share), hot = varying(heat), own = varying(seed), blue = varying(cold);
    const wisps = mx_noise_float(vec3(at.x.mul(1.5).sub(core.mul(2.4)), at.y.mul(2.1), own.mul(3).add(core.mul(1.6)))).add(mx_noise_float(vec3(at.x.mul(3.4).sub(core.mul(4)), at.y.mul(4.6), own.mul(5).add(core.mul(3)))).mul(0.55));
    // The edge is eaten away as it burns out
    const body = float(1).sub(length(at)).add(wisps.mul(0.62)).sub(core.mul(0.35)).toVar() as Float;
    const shape = smoothstep(0, 0.42, body);
    const burn = clamp(hot.mul(float(1.12).sub(pow(core, 0.75).mul(1.25))).mul(smoothstep(0, 1.05, body).mul(1.05).add(0.12)), 0, 1.2).toVar() as Float;
    const ember = mix(vec3(1, 0.2, 0.025), vec3(0.06, 0.16, 1), blue), flame = mix(vec3(1, 0.42, 0.07), vec3(0.12, 0.46, 1), blue), white = mix(vec3(1, 0.74, 0.32), vec3(0.62, 0.86, 1), blue);
    const fire = mix(mix(ember, flame, smoothstep(0.1, 0.55, burn)), white, smoothstep(0.6, 1.1, burn)).mul(pow(burn, 2.4)).mul(FIERCE);
    const air = LIGHT.white(positionWorld, normalize(positionWorld.sub(cameraPosition)) as Node3);
    const soot = mix(air, air.mul(mix(vec3(0.2, 0.17, 0.15), vec3(0.55, 0.62, 0.75), blue)), smoothstep(0, 0.3, hot)).mul(mix(float(1), smoothstep(0.4, 0.8, core), smoothstep(0, 0.3, hot)));
    const fade = varying(smoothstep(0, 0.05, share).mul(smoothstep(1, 0.72, share)));
    const veil = shape.mul(mix(float(0.5), mix(float(0.62), float(0.4), smoothstep(0.35, 0.8, core)), smoothstep(0, 0.3, hot))).mul(fade).toVar() as Float;
    // Sparks are too small for wisps
    const small = varying(smoothstep(1.05, 1.15, heat)), dot_ = smoothstep(1, 0.2, length(at));
    const glow = mix(fire.mul(shape), mix(vec3(1, 0.42, 0.1), vec3(0.3, 0.62, 1), blue).mul(FIERCE * 1.6).mul(dot_).mul(max(core.oneMinus(), 0)), small);
    material.colorNode = glow.mul(fade).add(soot.mul(veil).mul(small.oneMinus()));
    material.opacityNode = veil.mul(small.oneMinus());
    this.object = new THREE.Sprite(material);
    this.object.count = PUFFS;
    this.object.renderOrder = 5;
    this.object.frustumCulled = false;
  }

  /** It lights things up right now. */
  get burning(): boolean {
    return this.lit > 0.02;
  }

  clear(): void {
    this.from.array.fill(-1e4);
    this.from.needsUpdate = true;
    this.owed.clear();
    this.blaze = this.lit = 0;
    FIRES.near.glow.value.setRGB(0, 0, 0);
  }

  /** Once per frame, before anything burns. */
  begin(time: number): void {
    this.time.value = time;
    this.blaze = 0;
  }

  private puff(at: Vec3, going: Vec3, { size, heat, life, drag }: Puff, before = 0, big = 1): void {
    const i = this.next = (this.next + 1) % PUFFS;
    this.from.setXYZW(i, at.x, at.y, at.z, this.time.value - before);
    this.speed.setXYZW(i, going.x, going.y, going.z, size * big * (0.75 + Math.random() * 0.5));
    this.look.setXYZW(i, heat, life * (0.8 + Math.random() * 0.4), drag, Math.random() * 40);
    this.from.needsUpdate = this.speed.needsUpdate = this.look.needsUpdate = true;
  }

  /** How many to give off this frame at so many per second. who keeps the change. */
  private due(who: object, rate: number, dt: number): number {
    const all = (this.owed.get(who) ?? 0) + rate * dt, whole = Math.floor(all);
    this.owed.set(who, all - whole);
    return whole;
  }

  /** A stream of flame for one frame, from a mouth that moves with `carried`. lit: metres of it that give light, so that it never shines from inside whoever it hits. */
  jet(who: object, mouth: Vec3, aim: Vec3, carried: Vec3, dt: number, big = 1, lit = 40): void {
    const reach = Math.min(Math.max(lit, 6), 40);
    const n = this.due(who, 190 * Math.sqrt(big), dt);
    for (let k = 0; k < n; k++) {
      const before = ((k + Math.random()) / n) * dt, spark = Math.random() < 0.13, pace = (spark ? 95 : 118 * (0.8 + Math.random() * 0.4)) * Math.sqrt(big), spread = (spark ? 14 : 6.5) * big;
      w.set(carried.x + aim.x * pace + off() * spread, carried.y + aim.y * pace + off() * spread, carried.z + aim.z * pace + off() * spread);
      v.set(mouth.x - carried.x * before, mouth.y - carried.y * before, mouth.z - carried.z * before);
      this.puff(v, w, spark ? SPARK : JET, before, big);
    }
    this.shine(v.set(mouth.x + aim.x * 5, mouth.y + aim.y * 5, mouth.z + aim.z * 5), tip.set(mouth.x + aim.x * reach, mouth.y + aim.y * reach, mouth.z + aim.z * reach), Math.sqrt(big), 4 * big, undefined, 1 / Math.sqrt(big));
  }

  /** Fire welling up in a throat before it is let go. share: how far it has come. */
  gather(who: object, mouth: Vec3, aim: Vec3, carried: Vec3, share: number, dt: number, big = 1): void {
    for (let k = this.due(who, 50 + 90 * share, dt); k > 0; k--) {
      const spark = Math.random() < 0.3;
      w.set(carried.x + aim.x * 3 + off() * (spark ? 9 : 2.4), carried.y + aim.y * 3 + off() * (spark ? 9 : 2.4) + 1, carried.z + aim.z * 3 + off() * (spark ? 9 : 2.4));
      this.puff(mouth, w, spark ? SPARK : THROAT, 0, big);
    }
    this.shine(v.copy(mouth as THREE.Vector3), v, 0.25 + 0.5 * share, 3);
  }

  /** The tail that a flying bolt leaves in one frame. */
  bolt(who: object, at: Vec3, going: Vec3, dt: number, big = 1): void {
    const n = this.due(who, 105 * big, dt);
    for (let k = 0; k < n; k++) {
      const before = ((k + Math.random()) / n) * dt;
      v.set(at.x - going.x * before, at.y - going.y * before, at.z - going.z * before);
      w.set(going.x * 0.55 + off() * 3 * big, going.y * 0.55 + off() * 3 * big, going.z * 0.55 + off() * 3 * big);
      this.puff(v, w, Math.random() < 0.15 ? SPARK : TRAIL, before, big);
    }
    this.shine(v.copy(at as THREE.Vector3), v, 0.55 * big, 3 * big);
  }

  /** A hand-held flame for one frame. Swung about, it leaves an arc of fire behind. from: where it was one frame ago. */
  torch(who: object, from: Vec3, to: Vec3, fierce: number, dt: number): void {
    const n = this.due(who, 85 + 260 * fierce, dt);
    for (let k = 0; k < n; k++) {
      const share = (k + Math.random()) / n, spark = Math.random() < 0.05 + fierce * 0.12;
      v.set(from.x + (to.x - from.x) * share + off() * 0.035, from.y + (to.y - from.y) * share + off() * 0.03, from.z + (to.z - from.z) * share + off() * 0.035);
      w.set((to.x - from.x) / Math.max(dt, 1e-3) * 0.12 + off() * 0.25, 1.15 + Math.random() * 0.5 + fierce, (to.z - from.z) / Math.max(dt, 1e-3) * 0.12 + off() * 0.25);
      this.puff(v, w, spark ? CINDER : LICK, (1 - share) * dt);
    }
  }

  /** Glowing chips that fly off where a torch strikes. */
  cinders(at: Vec3, going: Vec3, n: number, spread: number): void {
    for (let k = 0; k < n; k++) {
      w.set(going.x + off() * spread, going.y + off() * spread, going.z + off() * spread);
      this.puff(at, w, k % 5 ? CINDER : LICK);
    }
  }

  /** Something on the ground burns for one frame. */
  smoulder(at: Vec3, dt: number): void {
    const n = this.due(at, 26, dt);
    for (let k = 0; k < n; k++) {
      const spark = Math.random() < 0.25;
      v.set(at.x + off() * 3, at.y + 0.3, at.z + off() * 3);
      w.set(off() + 1.2, spark ? 9 : 4.5 + Math.random() * 2, off());
      this.puff(v, w, spark ? SPARK : HEARTH);
    }
    this.shine(v.set(at.x, at.y + 3, at.z), v, 0.5, 5);
  }

  /** Fire bursts against something. */
  burst(at: Vec3, carried: Vec3, strength = 1): void {
    for (let k = 0; k < 34 * strength; k++) {
      const spark = k % 3 === 0, pace = spark ? 34 : 17;
      w.set(off(), off(), off()).normalize().multiplyScalar(pace * (0.5 + Math.random() * 0.7) * strength);
      w.x += carried.x * 0.8; w.y += carried.y * 0.8; w.z += carried.z * 0.8;
      this.puff(at, w, spark ? SPARK : BLAST);
    }
    this.blaze = Math.max(this.blaze, 1);
    this.shine(v.copy(at as THREE.Vector3), v, 2.4 * strength, 5);
  }

  /** Spray and torn air that a great body leaves behind it. */
  wake(at: Vec3, going: Vec3, n: number): void {
    for (let k = 0; k < n; k++) this.puff(at, w.set(going.x + off() * 6, going.y + off() * 5, going.z + off() * 6), VAPOUR, 0, 1.6);
  }

  /** A ring of air made visible, square to the way `going`. */
  boom(at: Vec3, going: Vec3): void {
    tip.copy(going as THREE.Vector3).normalize();
    const a = v.set(0, 1, 0).cross(tip).normalize().clone(), b = tip.clone().cross(a);
    for (let k = 0; k < 90; k++) {
      const turn = (k / 90) * Math.PI * 2, pace = 62 * (0.92 + Math.random() * 0.16);
      w.copy(a).multiplyScalar(Math.cos(turn)).addScaledVector(b, Math.sin(turn)).multiplyScalar(pace).addScaledVector(going as THREE.Vector3, 0.6);
      this.puff(at, w, VAPOUR);
    }
  }

  /** Tempest-Fire for one frame: burning air along the beam, and what it tears off where it strikes. */
  tempest(mouth: Vec3, aim: Vec3, long: number, struck: boolean, carried: Vec3, dt: number): void {
    const n = this.due(this, 70, dt);
    for (let k = 0; k < n; k++) {
      const share = Math.random() ** 2.2, far = share * Math.min(long, 60), spark = Math.random() < 0.45, pace = 70 + Math.random() * 60;
      v.set(mouth.x + aim.x * far, mouth.y + aim.y * far, mouth.z + aim.z * far);
      w.set(carried.x + aim.x * pace + off() * (spark ? 16 : 4), carried.y + aim.y * pace + off() * (spark ? 16 : 4), carried.z + aim.z * pace + off() * (spark ? 16 : 4));
      this.puff(v, w, spark ? BOLT_SPARK : PLASMA);
    }
    tip.set(mouth.x + aim.x * long, mouth.y + aim.y * long, mouth.z + aim.z * long);
    if (struck) for (let k = this.due(this.from, 60, dt); k > 0; k--) this.sear(tip, 1);
    this.shine(v.set(mouth.x + aim.x * 3, mouth.y + aim.y * 3, mouth.z + aim.z * 3), tip.set(mouth.x + aim.x * long * 0.8, mouth.y + aim.y * long * 0.8, mouth.z + aim.z * long * 0.8), 1.5, 4, AZURE, 30 / Math.max(long, 30));
  }

  /** Blue fire and sparks that spray off whatever lightning strikes. */
  sear(at: Vec3, n: number, carried: Vec3 = { x: 0, y: 0, z: 0 }): void {
    for (let k = 0; k < n; k++) {
      const spark = Math.random() < 0.6;
      w.set(off(), off(), off()).normalize().multiplyScalar((spark ? 38 : 13) * (0.4 + Math.random() * 0.8));
      w.x += carried.x; w.y += carried.y; w.z += carried.z;
      this.puff(at, w, spark ? BOLT_SPARK : SEAR);
    }
  }

  /** A flash that lights everything near for a moment. */
  flash(at: Vec3, strength: number, size: number, tint = AZURE): void {
    this.shine(v.copy(at as THREE.Vector3), v, strength, size, tint);
  }

  private shine(from: THREE.Vector3, to: THREE.Vector3, strength: number, size: number, tint = this.storm ? AZURE : AMBER, share = 1): void {
    if (strength < this.blaze) return;
    this.blaze = strength;
    this.tint.copy(tint).multiplyScalar(share);
    FIRES.near.set(from, to, size);
  }

  /** Once per frame, after everything that burns. */
  end(dt: number): void {
    if (!this.blaze && this.lit < 0.004) { this.lit = 0; return; }
    // Light comes at once and goes slowly
    this.lit = Math.max(this.blaze, this.lit * Math.exp(-dt * 7));
    const flicker = 1 + 0.12 * Math.sin(this.time.value * 47) + 0.08 * Math.sin(this.time.value * 71 + 1);
    FIRES.near.glow.value.copy(this.tint).multiplyScalar(this.lit * flicker * 1.1);
  }
}
