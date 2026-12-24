import * as THREE from 'three/webgpu';
import { abs, atan, clamp, float, length, max, mix, mx_noise_float, pow, smoothstep, sqrt, uniform, uv, vec3 } from 'three/tsl';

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

/**
 * A reptile's eye. The picture coordinates run over the ball as seen from the front, 0.5 in the middle, so the iris is drawn here and
 * its slit can narrow. The iris lies behind a wet, bulging cornea with a highlight of its own.
 */
export function eyeMaterial(sight: Sight, { inner, outer }: Iris = AMBER): THREE.Material {
  const material = new THREE.MeshPhysicalNodeMaterial({ metalness: 0 });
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
  material.colorNode = mix(mix(white, vec3(0.008, 0.005, 0.004), smoothstep(RIM + 0.14, RIM, r)), iris.mul(open).add(0.002), limb).mul(smoothstep(1.02, 0.7, r).mul(0.75).add(0.25));
  material.roughnessNode = float(0.38);
  // The hot rim round the slit is brightest, as if one looked through it into the fire
  const near = smoothstep(2.6, 1, slit).mul(open).add(0.45);
  material.emissiveNode = iris.mul(vec3(1, 0.62, 0.35)).mul(open).mul(limb).mul(near).mul(pow(out.oneMinus().mul(0.75).add(0.25), 0.8)).mul(burn).mul(6.5);
  material.clearcoatNode = float(1);
  material.clearcoatRoughnessNode = float(0.045);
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
