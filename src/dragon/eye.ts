import * as THREE from 'three/webgpu';
import {
  abs, atan, cameraPosition, clamp, dot, float, length, max, mix, mx_noise_float, normalize, normalWorld, positionWorld, pow, reflect, smoothstep, sqrt, texture, uniform, uv, vec3,
} from 'three/tsl';
import { LIGHT } from '../light/surroundings';

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** What an eye shows of the dragon behind it. Change the numbers at any time. */
export interface Sight {
  /** 0 a hair-thin slit in full light, 1 wide open in the dark. */
  pupil: number;
  /** Light that the iris gives off by itself: 0 for a living animal, 1 for one with a furnace behind its eyes. */
  burn: number;
}
/** Colours of the iris: near the pupil and at its rim. */
export interface Iris { inner: number; outer: number }
export const AMBER: Iris = { inner: 0xf0b848, outer: 0x7a3a0c };
export const EMBER: Iris = { inner: 0xffb030, outer: 0xb82a06 };

/** paint: the colours of the eye. living: 1 where it is eye, 0 where the same picture shows the inside of a mouth. glow: light of its own. */
interface Look { paint: Vec3; living: Float; glow?: Vec3 }

/**
 * The iris as a picture. Gums, tongue and teeth are painted in its two lower corners.
 */
function painted(source: THREE.MeshStandardMaterial): Look {
  source.map!.anisotropy = 8;
  const living = smoothstep(0.075, 0.085, uv().y).max(smoothstep(0.075, 0.085, uv().x).mul(smoothstep(0.925, 0.915, uv().x))) as unknown as Float;
  // Light gathers in the amber and comes out again, so that a small eye in a dark face is seen from across a cave
  const paint = texture(source.map!).rgb as unknown as Vec3;
  const glow = paint.mul(vec3(1, 0.72, 0.4)).mul(smoothstep(0.06, 0.45, paint.x)).mul(living).mul(0.22) as Vec3;
  return { paint, living, glow };
}

/**
 * The iris drawn here, so that its slit can narrow. The picture coordinates run over the ball as seen from the front, 0.5 in the middle.
 */
function drawn(sight: Sight, { inner, outer }: Iris): Look {
  const at = uv().sub(0.5).mul(2).toVar(), r = length(at).toVar() as Float;
  const pupil = uniform(0).onRenderUpdate(() => sight.pupil) as unknown as Float, burn = uniform(0).onRenderUpdate(() => sight.burn) as unknown as Float;
  const RIM = 0.74;
  // Fibres run from the slit to the rim, in two layers
  const turn = atan(at.y, at.x), fibre = mx_noise_float(vec3(turn.mul(9), r.mul(2.2), 1.7)).mul(0.6).add(mx_noise_float(vec3(turn.mul(26), r.mul(3.5), 5.1)).mul(0.4)).toVar() as Float;
  const out = clamp(r.div(RIM), 0, 1).toVar() as Float;
  const [warm, dark] = [new THREE.Color(inner), new THREE.Color(outer)];
  const iris = mix(vec3(warm.r, warm.g, warm.b), vec3(dark.r, dark.g, dark.b), smoothstep(0.2, 1, out.add(fibre.mul(0.22)))).mul(fibre.mul(0.55).add(0.9)) as Vec3;
  // Two arcs that meet above and below: an almond, from a hair to nearly round
  const tall = float(0.63), wide = mix(float(0.045), float(0.4), pupil);
  const slit = abs(at.x).div(max(wide.mul(sqrt(max(at.y.div(tall).pow(2).oneMinus(), 0))), 0.002));
  const open = smoothstep(0.82, 1.12, slit).toVar() as Float;
  const limb = smoothstep(RIM + 0.03, RIM - 0.1, r) as Float;
  const white = vec3(0.2, 0.13, 0.08).mul(mx_noise_float(vec3(at.mul(7), 3)).mul(0.3).add(0.9)) as Vec3;
  const paint = mix(mix(white, vec3(0.008, 0.005, 0.004), smoothstep(RIM + 0.14, RIM, r)), iris.mul(open).add(0.002), limb).mul(smoothstep(1.02, 0.7, r).mul(0.75).add(0.25)) as Vec3;
  // Hottest round the slit, as if one looked through it into the fire
  const near = smoothstep(2.6, 1, slit).mul(open).add(0.45);
  const glow = iris.mul(vec3(1, 0.62, 0.35)).mul(open).mul(limb).mul(near).mul(pow(out.oneMinus().mul(0.75).add(0.25), 0.8)).mul(burn).mul(6.5) as Vec3;
  return { paint, living: float(1), glow };
}

/**
 * The eye of any dragon. The cornea mirrors the brightest part of the sky, wherever that is hidden: without a glint an eye looks dead.
 * Light that enters on one side gathers in the iris on the other. Without `alive` it shows the picture of its source.
 */
export function eyeMaterial(source: THREE.MeshStandardMaterial, alive?: { sight: Sight; iris: Iris }): THREE.Material {
  const { paint, living, glow } = alive ? drawn(alive.sight, alive.iris) : painted(source);
  const material = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.32, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04 });
  material.userData.hero = true; // a soft fill in deep shade, as the hide around it gets
  const toCamera = normalize(cameraPosition.sub(positionWorld)) as Vec3;
  const up = vec3(0, 1, 0);
  // The window or sky that lights the scene, seen from here a little above and to the side of whoever looks
  const right = normalize(up.cross(toCamera));
  const window = normalize(toCamera.add(up.mul(0.95)).sub(right.mul(0.55)));
  const mirrored = reflect(toCamera.negate(), normalWorld) as Vec3;
  const glint = smoothstep(0.955, 0.985, dot(mirrored, window)).add(smoothstep(0.985, 0.995, dot(mirrored, normalize(toCamera.sub(up.mul(0.4)).add(right.mul(0.5))))).mul(0.18));
  const sky = LIGHT.fill(positionWorld, up as unknown as Vec3);
  const across = pow(max(dot(normalWorld, normalize(toCamera.sub(window.mul(0.75)))), 0), 3);
  material.colorNode = paint.mul(mix(float(0.7), mix(float(0.9), float(1.5), across), living));
  material.roughnessNode = mix(float(0.55), float(0.32), living);
  material.clearcoatNode = living.mul(0.85).add(0.15);
  const wet = sky.mul(glint.mul(2.6)).add(paint.mul(sky).mul(across.mul(0.5).add(0.12))).mul(living) as Vec3;
  material.emissiveNode = glow ? wet.add(glow) : wet;
  return material;
}

/** Blinks now and then, and lets the pupil follow the light. */
export class Gaze {
  readonly sight: Sight = { pupil: 0.35, burn: 0 };
  /** How far the lids are shut by themselves, 0..1: tired, calmed, or narrowed in anger. */
  droop = 0;
  /** 0 dark, 1 full sun. */
  light = 0.6;
  /** 0..1: a dragon that attacks sees with wide pupils for a moment, then with narrow ones. */
  anger = 0;
  /** What the lids show now. */
  lids = 0;
  private next = 1.5 + Math.random() * 4;
  private since = 9;

  /** weight: how much slower than Vael everything about this dragon is. */
  constructor(private readonly weight = 1) {}

  blink(): void { this.since = 0; }

  update(dt: number): void {
    this.next -= dt;
    this.since += dt / this.weight;
    if (this.next <= 0) {
      this.blink();
      this.next = (Math.random() < 0.18 ? 0.35 : 2.4 + Math.random() * 5) * this.weight;
    }
    // Shut in 70 ms, open again in 160
    const { since } = this, shut = since < 0.07 ? since / 0.07 : Math.max(0, 1 - (since - 0.09) / 0.16);
    const rest = this.droop + (1 - this.droop) * 0.16 * this.anger;
    this.lids += (Math.max(rest, Math.min(shut, 1)) - this.lids) * (1 - Math.exp(-60 * dt / this.weight));
    const wish = THREE.MathUtils.clamp(0.85 - 0.8 * this.light - 0.3 * this.anger, 0.02, 1);
    // It narrows faster than it widens
    this.sight.pupil += (wish - this.sight.pupil) * (1 - Math.exp(-(wish < this.sight.pupil ? 7 : 1.6) * dt));
  }
}
