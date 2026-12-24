import * as THREE from 'three/webgpu';
import { cameraPosition, clamp, dot, exp, float, Fn, max, mx_noise_float, normalize, positionWorld, smoothstep, sqrt, vec3 } from 'three/tsl';
import { shared } from '../light/shared';
import { LIGHT } from '../light/surroundings';
import { AIR } from '../light/worldField';
import type { Jet, Thermal } from '../physics/wind';
import { overSolid, solidAway } from '../rendering/behind';
import { SUN } from '../rendering/sun';
import { Gulls } from '../world/gulls';
import { rng } from '../world/noise';
import { EFFECTS } from '.';
import { Litter } from './litter';
import type { Hold } from './pool';

type V3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** Where the camera looks. */
const EYE = shared(new THREE.Vector3(0, 0, -1));
/** Ropes of haze in an updraft, puffs on each, and how often each winds round on its way up. */
const ROPES = 2, KNOTS = 20, TURNS = 1.3;
/** Cloud on its top: so many puffs. Birds that circle in it. */
const CAP = 14, BIRDS = 26;
/** Metres within which the world's own columns are shown, and how many of them. */
const NEAR = 1200, MOST = 2;
const a = new THREE.Vector3(), b = new THREE.Vector3(), way = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3();

/**
 * Rising air shown by what it carries, as glider pilots read it: birds that circle in it, leaves and down that wind up it in streams, haze and
 * trembling air, and a small flat-bottomed cloud where it cools.
 */
export class RisingAir {
  readonly object = new THREE.Group();
  private hold?: Hold | undefined;
  private birds?: Gulls | undefined;
  private warm: readonly Thermal[] = [];
  private readonly litter = new Litter();

  constructor() {
    this.object.add(this.litter.object);
  }

  /** Of many columns, those near the eye. Once per picture, before update(). */
  follow(all: readonly Thermal[], eye: THREE.Vector3): void {
    const far = (t: Thermal) => Math.hypot(t.x - eye.x, t.z - eye.z, Math.max(t.low - eye.y, eye.y - t.high, 0));
    // One that is shown stays until it is well out of reach, so that none comes and goes at the border
    const near = all.filter((t) => far(t) < NEAR * EFFECTS.reach * (this.warm.includes(t) ? 1.15 : 1)).sort((p, q) => far(p) - far(q)).slice(0, MOST);
    if (near.length !== this.warm.length || near.some((t) => !this.warm.includes(t))) this.show(near);
  }

  show(thermals: readonly Thermal[], jets: readonly Jet[] = []): void {
    this.hide();
    this.warm = thermals;
    const { pool } = EFFECTS, random = rng(23), off = () => (random() - 0.5) * 2;
    const hold = this.hold = pool.hold(thermals.length * (6 + ROPES * KNOTS + CAP) + jets.length * 34);
    let n = 0;
    const slot = () => hold.slots[n++];
    /** Goes round in a circle, thicker towards the middle. */
    const about = (x: number, y: number, z: number, wide: number) => { const turn = random() * 6.3, far = wide * Math.sqrt(random()); return a.set(x + Math.cos(turn) * far, y, z + Math.sin(turn) * far); };
    for (const { x, z, radius, low, high, lift } of thermals) {
      const foot = Math.max(low, 2), tall = high - foot, seconds = tall / Math.max(lift, 6);
      const puff = (life: number, i: number, of: number) => ({ life, again: ((i + random() * 0.6) / of) * life });
      // Damp air drawn in at its foot
      for (let i = 0; i < 6; i++) pool.puff(about(x, foot, z, radius * 0.7), b.set(0, 0, 0), { size: 9 + random() * 7, grow: 2.4, rise: 1.6, white: 0.85, cover: 0.36, carried: 0.1, ...puff(16, i, 6) }, slot());
      // Ropes of haze that wind up it as fast as it lifts. Each puff climbs straight, but those next to each other on a rope start next to each
      // other round the foot, so the whole rope turns as it rises. Off-white, it is darker than cloud and paler than rock
      for (let rope = 0; rope < ROPES; rope++) for (let i = 0; i < KNOTS; i++) {
        const share = (i + random() * 0.7) / KNOTS, turn = (share * TURNS + rope / ROPES) * Math.PI * 2, far = radius * (0.42 + off() * 0.13);
        pool.puff(a.set(x + Math.cos(turn) * far, foot + 4, z + Math.sin(turn) * far), b.set(0, 0, 0), { soft: true, size: 9 + random() * 8, grow: 2.1, rise: tall / seconds, white: 0.62, cover: 0.2 + random() * 0.12, carried: 0.02, drag: 8, life: seconds, again: share * seconds }, slot());
      }
      // Where it cools, its damp turns to cloud: flat below, heaped up above
      for (let i = 0; i < CAP; i++) {
        const heap = i < CAP * 0.6 ? 0 : 1;
        pool.puff(about(x, high - 4 + heap * (13 + random() * 9), z, radius * (heap ? 0.2 : 0.38)), b.set(0, 0, 0), { size: 26 + random() * 12, grow: 1.5, rise: 0.25, white: 0.85, cover: 0.72, carried: 0.05, ...puff(34, i * 7 % CAP, CAP) }, slot());
      }
    }
    for (const { from, to, radius, speed } of jets) {
      way.set(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
      const long = way.length();
      side.crossVectors(way.normalize(), up.set(0, 1, 0)).normalize();
      up.crossVectors(side, way);
      const life = Math.min(long / speed, 30);
      for (let i = 0; i < 34; i++) {
        const start = random() * Math.max(long - speed * life, 1) + 4, turn = random() * 6.3, far = radius * 0.75 * Math.sqrt(random());
        a.set(from[0], from[1], from[2]).addScaledVector(way, start).addScaledVector(side, Math.cos(turn) * far).addScaledVector(up, Math.sin(turn) * far);
        pool.puff(a, b.copy(way).multiplyScalar(speed), { size: 4 + random() * 6, grow: 3.2, rise: 0, drag: 0.001, white: 0.9, cover: 0.1, carried: 0, life, again: ((i + random()) / 34) * life }, slot());
      }
    }
    this.litter.show(thermals);
    if (thermals.length) {
      // They ride at several heights, so that some are always about level with whoever comes
      const rounds = thermals.flatMap(({ x, z, low, high }) => [0.2, 0.42, 0.64, 0.86].map((share) => new THREE.Vector3(x, Math.max(low, 0) + (high - Math.max(low, 0)) * share, z)));
      this.birds = new Gulls([], rounds, thermals.length * BIRDS, 1.75, 2.7, true);
      this.object.add(this.birds);
    }
  }

  hide(): void {
    if (this.hold) EFFECTS.pool.drop(this.hold);
    this.hold = undefined;
    this.birds?.dispose();
    if (this.birds) this.object.remove(this.birds);
    this.birds = undefined;
    this.warm = [];
    this.litter.show([]);
  }

  /** Once per picture. */
  update(time: number, camera: THREE.Camera): void {
    this.birds?.update(time, camera);
    this.litter.update(time);
    const { shimmer } = EFFECTS, eye = camera.position;
    for (const { x, z, radius, low, high } of this.warm) {
      const foot = Math.max(low, 2), dx = eye.x - x, dz = eye.z - z, off = Math.hypot(dx, dz);
      if (eye.y < foot - 60 || eye.y > high + 60 || off > radius * 6) continue;
      // The air trembles before whatever stands behind it
      const level = THREE.MathUtils.clamp(eye.y, foot + 40, high - 60);
      if (off > radius * 0.9) shimmer.over(a.set(x, level, z), radius * 0.62, 110, 0.8 * (1 - THREE.MathUtils.smoothstep(off, radius * 3.5, radius * 6)), 14);
    }
  }
}

/** Error function, close enough for light. */
const erf = (x: Float): Float => { const y = x.mul(1.1283), z = y.mul(y); return y.div(sqrt(z.add(1).sub(z.div(z.mul(0.6).add(4.5))))).clamp(-1, 1) as Float; };

/**
 * Sunlight that comes through a gap and is seen in damp, dusty air. It is worked out for each line of sight, from the eye to whatever stands behind, so it has
 * no edge and no surface, and it may be stood in.
 */
export class Shaft {
  readonly object: THREE.Mesh;
  private readonly foot = shared(new THREE.Vector3());
  private readonly wide = shared(0.8);
  private readonly long = shared(14);
  private owed = 0;

  constructor() {
    const material = overSolid(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: false, side: THREE.BackSide, fog: false }));
    material.blendSrc = THREE.OneFactor;
    const axis = SUN.direction as unknown as V3, { foot, wide, long } = this;
    material.colorNode = Fn(() => {
      const away = positionWorld.sub(cameraPosition).toVar(), sight = normalize(away).toVar();
      const ahead = max(dot(sight, EYE as unknown as V3), 0.05), end = solidAway().div(ahead).toVar();
      const start = cameraPosition.sub(foot).toVar(), out = start.sub(axis.mul(dot(start, axis))).toVar(), across = sight.sub(axis.mul(dot(sight, axis))).toVar();
      const A = max(dot(across, across), 1e-4).toVar(), B = dot(out, across).toVar(), C = dot(out, out), root = sqrt(A).toVar();
      const thick = exp(max(C.sub(B.mul(B).div(A)), 0).div(wide.mul(wide)).negate()).mul(wide).mul(0.886).div(root)
        .mul(erf(A.mul(end).add(B).div(root.mul(wide)) as Float).sub(erf(B.div(root.mul(wide)) as Float))).toVar();
      const near = clamp(B.negate().div(A), 0, end).toVar(), at = cameraPosition.add(sight.mul(near)).toVar(), high = dot(at.sub(foot), axis).toVar();
      const ends = smoothstep(-0.6, 2.6, high).mul(smoothstep(long, long.mul(0.45), high));
      // Dust hangs in veils that drift through it, and the gap above breaks it into rays
      const drift = vec3(0, AIR.time.mul(-0.11), AIR.time.mul(0.07)), off = at.sub(foot).sub(axis.mul(high));
      const veils = mx_noise_float(at.mul(1.1).add(drift)).mul(0.45).add(mx_noise_float(at.mul(3.1).sub(drift.mul(1.7))).mul(0.25)).add(0.75);
      const rays = mx_noise_float(off.mul(2.6 as never).add(7)).mul(0.5).add(0.8);
      const forward = max(dot(sight, axis), 0), light = (LIGHT.sunlight as unknown as V3).mul(forward.mul(forward).mul(0.01).add(0.03));
      return light.mul(clamp(thick, 0, 2.5)).mul(ends).mul(max(veils, 0.1)).mul(max(rays, 0.1));
    })();
    material.opacityNode = float(0);
    this.object = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 12, 1).translate(0, 0.5, 0), material);
    this.object.name = 'shaft';
    this.object.frustumCulled = false;
    this.object.renderOrder = 5;
    this.object.visible = false;
    this.object.onBeforeRender = (_r, _s, camera) => { camera.getWorldDirection(EYE.value); };
  }

  /** on: where it falls. wide: metres from its middle to where it has faded. */
  place(on: THREE.Vector3, wide = 0.8, long = 14): void {
    this.foot.value.copy(on);
    this.wide.value = wide;
    this.long.value = long;
    this.object.visible = true;
  }

  /** Once per picture: it follows the sun. */
  update(dt: number): void {
    if (!this.object.visible) return;
    const { foot, wide, long, object } = this, sun = SUN.direction.value, reach = wide.value * 2.5;
    object.position.copy(foot.value).addScaledVector(sun, -1);
    object.quaternion.setFromUnitVectors(up.set(0, 1, 0), sun);
    object.scale.set(reach, long.value + 1, reach);
    // Specks of dust that shine only while they are in it
    const { r, g, b: blue } = LIGHT.sunlight.value;
    for (this.owed = Math.min(this.owed + dt * 9, 12); this.owed >= 1; this.owed--) {
      a.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(wide.value * 1.3).add(foot.value).addScaledVector(sun, 0.4 + Math.random() * 4);
      EFFECTS.pool.ember(a, b.set(0, -0.02, 0), { size: 0.0016 + Math.random() * 0.0018, life: 3 + Math.random() * 4, colour: new THREE.Color(r, g, blue).multiplyScalar(0.55), fall: -0.0001, drag: 0.5, dance: 0.16 });
    }
  }
}
