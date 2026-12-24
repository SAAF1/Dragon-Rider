import * as THREE from 'three/webgpu';
import { clamp, exp, float, length, max, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import { shared } from './shared';
import type { Mood } from './moods';

type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** Where the wind goes, over land, sea and sky alike. */
const COURSE = new THREE.Vector2(0.902, 0.433).normalize();
const SIZE = 64;
/** Metres across which the pattern of gusts repeats: broad fronts, and the flurries inside them. */
const FRONT = 310, FLURRY = 74;
/** Seconds for everything to get wet in a downpour, and to dry again. */
const SOAK = 18, DRY = 170;
/** Seconds for a wet hide to dry in the wind of flight. */
const AIRS = 20;

/** Soft noise that repeats, 0..1, spread out so that lulls and gusts both happen. */
function pattern(): Uint8Array {
  const out = new Float32Array(SIZE * SIZE), value = (x: number, y: number, seed: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };
  for (const [cells, weight] of [[4, 0.55], [9, 0.3], [19, 0.15]] as const) {
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const u = (x / SIZE) * cells, v = (y / SIZE) * cells, i = Math.floor(u), j = Math.floor(v);
      const f = (t: number) => t * t * (3 - 2 * t), a = f(u - i), b = f(v - j);
      const at = (p: number, q: number) => value(p % cells, q % cells, cells);
      out[y * SIZE + x]! += weight * ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b);
    }
  }
  return Uint8Array.from(out, (v) => Math.min(Math.max((v - 0.24) / 0.52, 0), 1) * 255);
}

/** The air of the world: one wind for grass, trees, sea, smoke, mist and cloud, what a dragon's wings do to it, and how wet it leaves things. */
export class WorldField {
  readonly time = shared(0);
  /** Metres per second, level. */
  readonly wind = shared(COURSE.clone().multiplyScalar(6));
  /** How far the wind has carried its gusts so far, near the ground and up where the clouds are. */
  readonly travel = shared(new THREE.Vector2());
  readonly aloft = shared(new THREE.Vector2());
  /** Rain falling now, and how wet it has left whatever lies open to it: both 0..1. */
  readonly rain = shared(0);
  readonly wet = shared(0);
  /** The dragon, and how hard its wings push the air away, in metres per second. */
  private readonly wings = shared(new THREE.Vector4(0, -1e4, 0, 0));
  /** Where whoever is played stands or flies, and how wet spray and falls have made them: 0..1. */
  readonly dripping = shared(new THREE.Vector4(0, -1e4, 0, 0));
  /** Extra wind where the player is, such as the stream down a canyon. */
  readonly local = new THREE.Vector2();
  private readonly data = pattern();
  private readonly map = new THREE.DataTexture(this.data, SIZE, SIZE, THREE.RedFormat);

  constructor() {
    this.map.wrapS = this.map.wrapT = THREE.RepeatWrapping;
    this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
    this.map.unpackAlignment = 1;
    this.map.needsUpdate = true;
  }

  /** Straight to what a mood brings, as if it had been so for a while. */
  settle(mood: Mood): void {
    this.rain.value = this.wet.value = rainOf(mood);
  }

  update(time: number, mood: Mood): void {
    const dt = THREE.MathUtils.clamp(time - this.time.value, 0, 0.25);
    this.time.value = time;
    const speed = 3.2 + 5.5 * mood.swell + 5 * mood.storm, base = COURSE.clone().multiplyScalar(speed);
    const ease = 1 - Math.exp(-dt / 1.5);
    this.wind.value.lerp(base.clone().add(this.local), dt > 0 ? ease : 1);
    this.travel.value.addScaledVector(this.wind.value, dt * 1.6);
    this.aloft.value.addScaledVector(base, dt * 0.75);
    this.rain.value += (rainOf(mood) - this.rain.value) * (1 - Math.exp(-dt / 4));
    const goal = this.rain.value;
    // Soaks fast and dries slowly, faster in the sun
    this.wet.value += (goal - this.wet.value) * (1 - Math.exp(-dt / (goal > this.wet.value ? SOAK : DRY * (1 + mood.veil))));
    this.wings.value.w *= Math.exp(-dt / 0.35);
  }

  /** The wings press on the air at a place, push metres per second at their strongest. */
  beat(at: { x: number; y: number; z: number }, push: number): void {
    this.wings.value.set(at.x, at.y, at.z, Math.max(push, this.wings.value.w));
  }

  /** How strongly the wind blows at a place just now: 0 in a lull, 1 in a gust. The gusts travel with the wind. */
  gust(xz: Vec2): Float {
    const at = xz.sub(this.travel);
    return texture(this.map, at.div(FRONT)).level(float(0)).r.mul(0.62).add(texture(this.map, at.div(FLURRY)).level(float(0)).r.mul(0.38)) as unknown as Float;
  }

  /** The same gusts for the parts of the game that do not run on the graphics chip. */
  gustAt(x: number, z: number): number {
    const read = (u: number, v: number) => {
      const p = (u - Math.floor(u)) * SIZE - 0.5, q = (v - Math.floor(v)) * SIZE - 0.5, i = Math.floor(p), j = Math.floor(q), a = p - i, b = q - j;
      const at = (m: number, n: number) => this.data[((n + SIZE) % SIZE) * SIZE + ((m + SIZE) % SIZE)]! / 255;
      return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
    };
    const { x: tx, y: tz } = this.travel.value;
    return read((x - tx) / FRONT, (z - tz) / FRONT) * 0.62 + read((x - tx) / FLURRY, (z - tz) / FLURRY) * 0.38;
  }

  /** Water strikes whoever is played, 0 not at all to 1 in the thick of a fall. Call every frame, so that they dry again. */
  drip(at: { x: number; y: number; z: number }, water: number, dt: number): void {
    const { value } = this.dripping, soaked = value.w + Math.max(water - value.w, 0) * (1 - Math.exp(-dt / 0.35));
    value.set(at.x, at.y, at.z, Math.max(water > 0.05 ? Math.min(soaked, 1) : value.w - dt / AIRS, 0));
  }

  /** How wet that has left a thing at p, 0..1. Only for hides, skin and clothes. */
  drenched(p: Vec3): Float {
    return this.dripping.w.mul(smoothstep(10, 7, length(p.sub(this.dripping.xyz)))) as Float;
  }

  /** What the wings add to the wind at a place: outwards along the ground from under them, strongest in a ring. */
  wash(p: Vec3): Vec2 {
    const off = p.xz.sub(this.wings.xz), far = length(off).toVar(), below = this.wings.y.sub(p.y);
    const near = exp(far.mul(far).div(-150)).mul(smoothstep(0, 3.5, far)).mul(smoothstep(-4, 1, below)).mul(smoothstep(24, 4, below));
    return off.div(max(far, 0.1)).mul(near).mul(this.wings.w) as Vec2;
  }

  /** The wind at a place, gusts and wings included, in metres per second. */
  blow(p: Vec3): Vec2 {
    return this.wind.mul(this.gust(p.xz as Vec2).mul(1.35).add(0.3)).add(this.wash(p)) as Vec2;
  }

  /** The place measured along the wind and across it. */
  along(xz: Vec2): Vec2 {
    return vec2(xz.x.mul(COURSE.x).add(xz.y.mul(COURSE.y)), xz.y.mul(COURSE.x).sub(xz.x.mul(COURSE.y))) as Vec2;
  }

  /** How wet weather has left a surface facing up by so much, 0..1. open: the share of sky above it. */
  soaked(up: Float, open: Float): Float {
    return clamp(this.wet.mul(up.mul(0.35).add(0.75)).mul(smoothstep(0.05, 0.4, open)), 0, 1) as Float;
  }

  /** Metres that something light has been carried after some seconds in the wind at a place. */
  carried(p: Vec3, seconds: Float): Vec3 {
    const by = this.blow(p).mul(seconds);
    return vec3(by.x, 0, by.y) as Vec3;
  }
}

const rainOf = (mood: Mood) => THREE.MathUtils.smoothstep(mood.storm, 0.5, 0.95) * 0.85 + THREE.MathUtils.smoothstep(mood.veil, 0.55, 0.85) * 0.35;

export const AIR = new WorldField();
