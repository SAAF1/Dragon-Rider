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
import type { Hold } from './pool';

type V3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** Where the camera looks. */
const EYE = shared(new THREE.Vector3(0, 0, -1));
/** Leaves and dry grass that the wind has picked up. */
const LITTER = [0x8a6a2a, 0x6d7a35, 0xa5823a, 0x5c4a28].map((c) => new THREE.Color(c));
/** Ropes of mist in an updraft, puffs on each, and how often each winds round on its way up. */
const ROPES = 2, KNOTS = 24, TURNS = 1.3;
const a = new THREE.Vector3(), b = new THREE.Vector3(), way = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3();

/** Rising air shown by what it carries: spray at its foot, a few thin wisps, leaves, gulls that hang in it, and a small cloud where it cools. */
export class RisingAir {
  readonly object = new THREE.Group();
  private hold?: Hold | undefined;
  private birds?: Gulls | undefined;

  show(thermals: readonly Thermal[], jets: readonly Jet[] = []): void {
    this.hide();
    const { pool } = EFFECTS, random = rng(23), off = () => (random() - 0.5) * 2;
    const hold = this.hold = pool.hold(thermals.length * (6 + ROPES * KNOTS + 5 + 26) + jets.length * 34);
    let n = 0;
    const slot = () => hold.slots[n++];
    /** Goes round in a circle, thicker towards the middle. */
    const about = (x: number, y: number, z: number, wide: number) => { const turn = random() * 6.3, far = wide * Math.sqrt(random()); return a.set(x + Math.cos(turn) * far, y, z + Math.sin(turn) * far); };
    for (const { x, z, radius, low, high } of thermals) {
      const foot = Math.max(low, 2), tall = high - foot;
      const puff = (life: number, i: number, of: number) => ({ life, again: ((i + random() * 0.6) / of) * life });
      // Damp air drawn in over the water
      for (let i = 0; i < 6; i++) pool.puff(about(x, foot, z, radius * 0.7), b.set(0, 0, 0), { size: 9 + random() * 7, grow: 2.4, rise: 1.6, white: 0.85, cover: 0.42, carried: 0.1, ...puff(16, i, 6) }, slot());
      // Ropes of damp air that wind up it. Each puff climbs straight, but those next to each other on a rope start next to each other round the foot,
      // so the whole rope turns as it rises: that is what an eye picks out from far away
      const climb = tall / 17;
      for (let rope = 0; rope < ROPES; rope++) for (let i = 0; i < KNOTS; i++) {
        const share = i / KNOTS, turn = (share * TURNS + rope / ROPES) * Math.PI * 2, far = radius * (0.42 + off() * 0.07);
        pool.puff(a.set(x + Math.cos(turn) * far, foot + 4, z + Math.sin(turn) * far), b.set(0, 0, 0), { size: 9 + random() * 4, grow: 1.9, rise: climb, white: 1, cover: 0.34, carried: 0.03, drag: 8, life: 17, again: share * 17 }, slot());
      }
      // Where it cools, its damp turns to cloud
      for (let i = 0; i < 5; i++) pool.puff(about(x, high - 8 + off() * 4, z, radius * 0.4), b.set(0, 0, 0), { size: 17 + random() * 9, grow: 2, rise: 0.35, white: 0.9, cover: 0.7, carried: 0.12, ...puff(30, i, 5) }, slot());
      for (let i = 0; i < 26; i++) {
        const s = slot(), life = tall / (9 + random() * 5);
        if (s !== undefined) pool.leaf(a.set(x, foot + tall * 0.05, z), { size: 0.28 + random() * 0.3, life, colour: LITTER[Math.floor(random() * LITTER.length)]!, round: radius * (0.15 + random() * 0.5), high: tall * (0.6 + random() * 0.35), again: random() * life, turn: (0.35 + random() * 0.45) * (random() < 0.85 ? 1 : -1) }, s);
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
    if (thermals.length) {
      this.birds = new Gulls([], thermals.map(({ x, z, low, high }, i) => new THREE.Vector3(x, Math.min(low + (high - low) * (0.62 + 0.12 * (i % 2)), 330), z)), thermals.length * 10, 1.15);
      this.object.add(this.birds);
    }
  }

  hide(): void {
    if (this.hold) EFFECTS.pool.drop(this.hold);
    this.hold = undefined;
    this.birds?.dispose();
    if (this.birds) this.object.remove(this.birds);
    this.birds = undefined;
  }

  /** Once per picture. */
  update(time: number, camera: THREE.Camera): void {
    this.birds?.update(time, camera);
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
