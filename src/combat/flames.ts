import * as THREE from 'three/webgpu';
import {
  atan, cameraPosition, cameraViewMatrix, cameraWorldMatrix, clamp, cos, cross, dot, float, fract, instancedBufferAttribute, length, log2, max, mix, mx_noise_float, normalize, pow, select, sin, smoothstep, texture, uniform, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { EFFECTS } from '../effects';
import { film } from '../effects/pool';
import { vapour } from '../rendering/froth';
import { FIRES } from '../light/fires';
import { LIGHT } from '../light/surroundings';
import type { Vec3 } from '../physics/flightModel';
import { aloft, softly } from '../rendering/behind';

type Node3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;
const PUFFS = 900;
/** Lengths of the heat's pattern that leave a mouth per second. */
const STREAKS = 1.8;
/** Brightness of the hottest flame, on the scale of the sun's light. */
const FIERCE = 1.25;
export const AMBER = new THREE.Color(1, 0.4, 0.1), AZURE = new THREE.Color(0.2, 0.5, 1);

/** How a puff starts out. heat: 1 white-hot, 0 plain vapour, and 3 more for Tempest-Fire, which burns blue. drag: how soon the air stops it, per second. */
export interface Puff { size: number; heat: number; life: number; drag: number; /** All of nearly the same size. */ even?: boolean }
const JET: Puff = { size: 8, heat: 1, life: 1.7, drag: 1.35, even: true };
const SPARK: Puff = { size: 0.16, heat: 1.2, life: 1.5, drag: 1.1 };
const THROAT: Puff = { size: 1.35, heat: 1, life: 0.34, drag: 2 };
const TRAIL: Puff = { size: 2.3, heat: 0.95, life: 0.5, drag: 2.2 };
const BLAST: Puff = { size: 4.4, heat: 1, life: 1.3, drag: 3.4 };
/** Where one fire is pressed against another: it has no time to turn to soot. */
const FRONT: Puff = { size: 5, heat: 1, life: 0.62, drag: 3 };
const BOLT_SPARK: Puff = { size: 0.13, heat: 4.3, life: 0.7, drag: 2.4 };
const PLASMA: Puff = { size: 2.6, heat: 3.85, life: 0.34, drag: 3 };
const SEAR: Puff = { size: 4.6, heat: 3.9, life: 0.5, drag: 3.4 };
const VAPOUR: Puff = { size: 4.4, heat: 0, life: 1.1, drag: 2.6 };

const DROP = new THREE.Color(14, 5, 1), BLUE_DROP = new THREE.Color(3, 7, 15);
/** Share of the puffs that are drawn when each is so many times as wide as it is far away. */
const keptShare = (seen: Float) => clamp(float(0.36).div(seen.max(0.01)).pow(2), 0.16, 1);
const v = new THREE.Vector3(), w = new THREE.Vector3(), tip = new THREE.Vector3();
const off = () => (Math.random() - 0.5) * 2;

/** All the fire of a fight in one draw: jets, bolts, bursts, sparks, and the smoke and vapour that they leave. */
export class Flames {
  readonly object: THREE.Sprite;
  private readonly time = uniform(0);
  private readonly from = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4).fill(-1e4), 4);
  private readonly speed = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4);
  private readonly look = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4).fill(1), 4);
  /** Which way the stream goes that a puff belongs to, or nothing for a burst. */
  private readonly stream = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4);
  private next = 0;
  /** When the last puff will have burnt out. Until the next one there is nothing to draw. */
  private until = -1e4;
  private readonly owed = new Map<object, number>();
  /** The one light that all this fire shares. */
  private blaze = 0;
  private lit = 0;
  private readonly tint = AMBER.clone();

  /** storm: the blue-white fire of a Tempest-Vein. */
  constructor(private readonly storm = false) {
    const material = aloft(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false }), true);
    // The light is worked out with its cover in it: fire adds its own, and hides some of the fire behind it, or a thick flame would be nothing but white
    Object.assign(material, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
    const from = instancedBufferAttribute<'vec4'>(this.from, 'vec4'), speed = instancedBufferAttribute<'vec4'>(this.speed, 'vec4'), look = instancedBufferAttribute<'vec4'>(this.look, 'vec4'), stream = instancedBufferAttribute<'vec4'>(this.stream, 'vec4');
    const [life, drag, seed] = [look.y, look.z, look.w], cooled = smoothstep(1.6, 2.4, look.x), heat = look.x.sub(cooled.mul(3)), cold = storm ? float(1) : cooled;
    const age = this.time.sub(from.w), share = clamp(age.div(life), 0, 1);
    const slowed = age.mul(drag).negate().exp().oneMinus().div(drag), now = age.mul(drag).negate().exp();
    const place = from.xyz.add(speed.xyz.mul(slowed));
    // It rolls and rises more the longer it has burnt
    const roll = vec3(mx_noise_float(place.mul(0.16).add(seed)), mx_noise_float(place.mul(0.16).add(seed.mul(1.7)).add(9)), mx_noise_float(place.mul(0.16).add(seed.mul(2.3)).add(21)));
    const centre = place.add(roll.mul(share.mul(share)).mul(speed.w).mul(0.7)).add(vec3(0, age.mul(age).mul(3.4).mul(heat.min(1)), 0)) as Node3;
    material.positionNode = centre;
    // Billows point the way they fly while they are fast, and then roll over
    const flying = cameraViewMatrix.mul(vec4(speed.xyz.mul(now), 0)).xy, pace = length(flying), pace3 = length(speed.xyz).mul(now), turn = atan(flying.y, flying.x).add(fract(seed.mul(3.7)).sub(0.5).mul(share.mul(3).add(0.5))) as unknown as Float;
    material.rotationNode = turn;
    const small = varying(smoothstep(1.05, 1.15, heat)), grown = speed.w.mul(mix(float(0.2), float(1), pow(share, 0.62))), size = grown.mul(mix(float(1.9), float(1), smoothstep(1.05, 1.15, heat)));
    // Fire that comes straight at the eye would cover the whole picture thirty times over. Of the puffs that fill much of it only some are drawn, each of
    // them thicker, and none that is about to be flown through
    const away = length(centre.sub(cameraPosition)), kept = keptShare(size.div(away.max(0.1)) as Float).toVar(), stays = smoothstep(kept.add(0.12), kept, fract(seed.mul(11.7)).mul(1.12)).mul(smoothstep(size.mul(0.3), size.mul(0.65), away)).toVar();
    const wide = vec2(size.mul(pace.mul(0.02).min(1.1).add(1)), size), flat = uv().sub(0.5).mul(wide), c = cos(turn), s = sin(turn);
    const spot = varying(centre.add(cameraWorldMatrix.mul(vec4(flat.x.mul(c).sub(flat.y.mul(s)), flat.x.mul(s).add(flat.y.mul(c)), 0, 0)).xyz)) as Node3;
    material.scaleNode = wide.mul(stays.greaterThan(0.01).select(float(1), float(0)));

    const at = uv().sub(0.5).mul(2), core = varying(share), hot = varying(heat), own = varying(seed), blue = varying(cold);
    const level = varying(clamp(log2(away.mul(0.19).div(size).max(1)), 0, 4)) as Float;
    // The film of a rolling puff, simulated once. rg: which way each spot faces, b: how open it lies, a: how much there is of it
    const cell = select(fract(own.mul(7.3)).greaterThan(0.5), vec2(uv().x, uv().y), vec2(uv().x, uv().y.oneMinus())) as unknown as THREE.Node<'vec2'>;
    /*
     * How hot it is, is one pattern for the whole fire and not one for each puff, or one could count them. In a stream it is carried along: what lies ahead
     * on the way was breathed out earlier, so the moment when a spot left the mouth says where on the pattern it is. Across the stream, and all round
     * in a burst, metres from the mouth say it.
     */
    const flows = stream.w, run = pace3.max(22), across = normalize(cross(mix(vec3(0, 1, 0), stream.xyz, flows), cameraPosition.sub(centre)).add(vec3(1e-3, 0, 0))), upwards = normalize(cross(across, cameraPosition.sub(centre)));
    // Whoever looks along a stream sees none of its length, but its face, on which the pattern lies as in a burst
    const face = mix(float(1), smoothstep(0.55, 0.95, dot(stream.xyz, normalize(cameraPosition.sub(centre))).abs()), flows), still = upwards.mul(face).mul(0.055) as Node3, carried = stream.xyz.div(run).mul(-STREAKS).mul(flows) as Node3;
    const first = still.add(carried) as Node3, second = across.mul(mix(float(0.055), float(0.05), flows)) as Node3;
    const along = varying(vec4(first, dot(still, from.xyz).negate().sub(dot(carried, centre)).add(mix(this.time.mul(-0.35), from.w.mul(STREAKS), flows)))), aside = varying(vec4(second, dot(second, from.xyz).negate()));
    const shared = vec2(dot(spot, along.xyz).add(along.w), dot(spot, aside.xyz).add(aside.w)).toVar();
    const broad = texture(vapour(), shared).toVar(), fine = texture(vapour(), shared.mul(vec2(2.3, 2.7)).add(broad.zw.sub(0.5).mul(0.12)).add(0.37)).toVar();
    const read = film(EFFECTS.films[1], core.mul(0.5).add(fract(own.mul(3.1)).mul(0.14)).add(0.34).mul(63) as Float, cell, level).toVar();
    const open = mix(read.z, broad.x.mul(0.6).add(fine.x.mul(0.5)), 0.75), worn = core.mul(core).mul(0.4), thick = clamp(read.w.sub(worn).div(worn.oneMinus()), 0, 1).mul(smoothstep(1, 0.25, length(at))).mul(1.25).min(1).mul(smoothstep(core.mul(0.75).sub(0.3), core.mul(0.75).add(0.15), broad.x.mul(0.65).add(fine.y.mul(0.35)))).toVar() as Float;
    // Hottest at first and deep between its folds. What bulges out has met the air, and cools to soot first
    const warm = hot.mul(float(1.1).sub(pow(core, 0.6).mul(1.36))).add(float(0.5).sub(open).mul(core.mul(0.9).add(0.7)).mul(smoothstep(0, 0.3, hot))).toVar() as Float;
    const burn = clamp(warm, 0, 1.2).toVar() as Float;
    // Under a high sun the eye is set for more light, and the same fire would look dull
    const bright = dot(LIGHT.sunlight as unknown as Node3, vec3(0.21, 0.72, 0.07)).mul(0.45).add(FIERCE).toVar();
    const ember = mix(vec3(1, 0.13, 0.012), vec3(0.05, 0.12, 1), blue), flame = mix(vec3(1, 0.31, 0.035), vec3(0.09, 0.36, 1), blue), gold = mix(vec3(1, 0.52, 0.14), vec3(0.42, 0.76, 1), blue);
    const fire = mix(mix(ember, flame, smoothstep(0.08, 0.5, burn)), gold, smoothstep(0.55, 1.1, burn)).mul(pow(burn, 1.9)).mul(bright);
    // What has burnt out: soot, or plain vapour, in the light of the place. One reading of it does for a whole puff
    const sight = normalize(centre.sub(cameraPosition)) as Node3, air = varying(LIGHT.white(centre, sight)), smoky = smoothstep(0, 0.3, hot);
    const lit = air.mul(mix(vec3(1), mix(vec3(0.16, 0.14, 0.13), vec3(0.5, 0.58, 0.72), blue), smoky)).mul(open.mul(0.8).add(0.25));
    const fade = varying(smoothstep(0, 0.04, share).mul(smoothstep(1, 0.5, share)).mul(stays)), dense = varying(kept);
    const cover = thick.mul(mix(float(0.42), mix(float(0.8), float(0.5), smoothstep(0.4, 0.8, core)), smoky)).div(mix(dense, float(1), 0.35)).min(0.95).mul(fade).mul(softly(1.5)).toVar() as Float;
    // Sparks are too small for folds
    const dot_ = smoothstep(1, 0.2, length(at)).mul(fade), glint = mix(vec3(1, 0.42, 0.1), vec3(0.3, 0.62, 1), blue).mul(FIERCE * 6).mul(dot_).mul(max(core.oneMinus(), 0));
    material.colorNode = mix(fire.add(lit).mul(cover), glint, small);
    material.opacityNode = cover.mul(small.oneMinus());
    this.object = new THREE.Sprite(material);
    this.object.count = 0;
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
    this.until = -1e4;
    this.object.count = 0;
    this.owed.clear();
    this.blaze = this.lit = 0;
    FIRES.near.glow.value.setRGB(0, 0, 0);
  }

  /** Once per frame, before anything burns. */
  begin(time: number): void {
    this.time.value = time;
    this.object.count = time < this.until ? PUFFS : 0;
    this.blaze = 0;
  }

  private puff(at: Vec3, going: Vec3, { size, heat, life, drag, even }: Puff, before = 0, big = 1, along?: Vec3): void {
    const i = this.next = (this.next + 1) % PUFFS;
    this.from.setXYZW(i, at.x, at.y, at.z, this.time.value - before);
    this.speed.setXYZW(i, going.x, going.y, going.z, size * big * (even ? 0.8 + Math.random() * 0.45 : 0.55 + Math.random() ** 2 * 1.1));
    this.look.setXYZW(i, heat, life * (0.8 + Math.random() * 0.4), drag, Math.random() * 40);
    this.stream.setXYZW(i, along?.x ?? 0, along?.y ?? 0, along?.z ?? 0, along ? 1 : 0);
    this.until = Math.max(this.until, this.time.value + life * 1.2);
    this.object.count = PUFFS;
    this.from.needsUpdate = this.speed.needsUpdate = this.look.needsUpdate = this.stream.needsUpdate = true;
  }

  /** How many to give off this frame at so many per second. who keeps the change. */
  private due(who: object, rate: number, dt: number): number {
    const all = (this.owed.get(who) ?? 0) + rate * dt, whole = Math.floor(all);
    this.owed.set(who, all - whole);
    return whole;
  }

  /** A stream of flame for one frame, from a mouth that moves with `carried`. lit: metres of it that give light, so that it never shines from inside whoever it hits. stop: metres until something holds it up. */
  jet(who: object, mouth: Vec3, aim: Vec3, carried: Vec3, dt: number, big = 1, lit = 40, stop = Infinity): void {
    // Held up on its way, it burns out where it is stopped
    const range = (life: number) => (118 * Math.sqrt(big) * (1 - Math.exp(-JET.drag * life))) / JET.drag;
    // The sooner it is stopped, the shorter it burns, or it would pile up there as a wall of smoke
    const life = JET.life * (0.28 + 0.72 * Math.min(1, stop / range(JET.life))), held = Math.min(1, Math.max(stop / range(life), 0.1)), tongue = { ...JET, life };
    const reach = Math.min(Math.max(lit, 6), 40);
    const n = this.due(who, (this.storm ? 150 : 115) * Math.sqrt(big) * Math.max(Math.sqrt(EFFECTS.pool?.share ?? 1), 1), dt);
    for (let k = 0; k < n; k++) {
      const before = ((k + Math.random()) / n) * dt, spark = Math.random() < 0.13, pace = (spark ? 95 : 118 * (0.8 + Math.random() * 0.4)) * Math.sqrt(big) * held, spread = (spark ? 14 : 8) * big * Math.sqrt(held);
      w.set(carried.x + aim.x * pace + off() * spread, carried.y + aim.y * pace + off() * spread, carried.z + aim.z * pace + off() * spread);
      v.set(mouth.x - carried.x * before, mouth.y - carried.y * before, mouth.z - carried.z * before);
      this.puff(v, w, spark ? SPARK : tongue, before, big, aim);
      // Burning drops fall out of it and go on burning
      if (Math.random() < 0.3) EFFECTS.pool?.ember(v, w.multiplyScalar(0.35 + Math.random() * 0.5), { size: 0.025 + Math.random() * 0.045, life: 1.4 + Math.random() * 1.8, colour: this.storm ? BLUE_DROP : DROP, fall: 7, drag: 0.9, carried: 0.4 }, before);
    }
    // The air shakes round it
    EFFECTS.shimmer.over(tip.set(mouth.x + aim.x * 12, mouth.y + aim.y * 12 + 1, mouth.z + aim.z * 12), 7, 5);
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
      this.puff(v, w, Math.random() < 0.15 ? SPARK : TRAIL, before, big, tip.copy(going as THREE.Vector3).normalize());
    }
    this.shine(v.copy(at as THREE.Vector3), v, 0.55 * big, 3 * big);
  }

  /** Fire bursts against something. */
  burst(at: Vec3, carried: Vec3, strength = 1): void {
    // Burning scraps rain down from it
    EFFECTS.pool && EFFECTS.sparks(26 * strength, at, { x: carried.x * 0.6, y: carried.y * 0.6 + 5, z: carried.z * 0.6 }, 13 * strength, { colour: this.storm ? BLUE_DROP : DROP, size: 0.05, life: 2.2, drag: 0.7 });
    for (let k = 0; k < 40 * strength; k++) {
      const spark = k % 3 === 0, pace = spark ? 34 : 17;
      w.set(off(), off(), off()).normalize().multiplyScalar(pace * (spark ? 0.5 + Math.random() * 0.7 : 0.15 + Math.random() * 1.05) * strength);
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

  /** Two fires that press against each other, one frame of it. */
  crush(at: Vec3, fierce: number, dt: number): void {
    for (let k = this.due(this.look, 90 + 70 * fierce, dt); k > 0; k--) {
      const spark = Math.random() < 0.4, blue = Math.random() < 0.5;
      w.set(off(), off(), off()).normalize().multiplyScalar((spark ? 52 : 15) * (0.5 + Math.random() * 0.8));
      this.puff(at, w, spark ? (blue ? BOLT_SPARK : SPARK) : blue ? SEAR : FRONT, 0, spark ? 2 : 1.3 + 0.5 * fierce);
    }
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
    // Mist takes on some of its colour, but never so much that the fire itself is lost in it
    FIRES.near.haze.value = 0.3;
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
