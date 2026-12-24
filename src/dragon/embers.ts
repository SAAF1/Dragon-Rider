import * as THREE from 'three/webgpu';
import { cameraPosition, float, length, mix, mx_noise_float, positionGeometry, positionWorld, pow, smoothstep, texture, uniform, vec3 } from 'three/tsl';
import type { WingRest } from './hide';

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** Fire inside a dragon. heat: 0 cold ash, 0.3 smoulders at rest, 1 about to breathe. time in seconds. */
export interface Hearth { heat: number; time: number }

/** From dull red through orange to yellow, by how hot it is. Brightness rises much faster than colour changes. */
const glowing = (hot: Float): Vec3 => mix(mix(vec3(0.75, 0.035, 0.004), vec3(1, 0.17, 0.015), smoothstep(0.1, 0.5, hot)), vec3(1, 0.5, 0.12), smoothstep(0.55, 1.15, hot)).mul(pow(hot, 2.2)) as Vec3;

/** Metres in the rest pose, whichever way the file packs its positions: see WingRest in hide.ts. */
const ofMesh = (what: 'scale' | 'offset') => uniform(new THREE.Vector3()).onObjectUpdate(({ object }) => (object!.userData.rest as WingRest)[what]) as unknown as Vec3;
const place = (): Vec3 => positionGeometry.mul(ofMesh('scale')).add(ofMesh('offset')).toVarying() as Vec3;

const heatOf = (hearth: Hearth): { heat: Float; stir: Float } => {
  const heat = uniform(0).onRenderUpdate(() => hearth.heat) as unknown as Float, time = uniform(0).onRenderUpdate(() => hearth.time);
  const p = place();
  // Embers breathe: slow patches that wander outwards from the chest, and a quicker flicker on top
  const slow = mx_noise_float(vec3(p.x.mul(1.3), p.y.mul(1.3).sub(time.mul(0.35)), p.z.mul(1.1).sub(time.mul(0.5))));
  const quick = mx_noise_float(vec3(p.x.mul(5), p.y.mul(5).sub(time.mul(1.7)), p.z.mul(5)));
  return { heat, stir: slow.mul(0.45).add(quick.mul(0.16)).add(1) as Float };
};

/** Let cracks in the hide glow. Blue in the data map says how deep in the fire each point lies: see embers() in rivals.py. */
export function kindleHide(material: THREE.MeshPhysicalNodeMaterial, source: THREE.MeshStandardMaterial, hearth: Hearth): void {
  const { heat, stir } = heatOf(hearth), deep = texture(source.roughnessMap!).b as unknown as Float;
  // As it heats, the glow spreads from the deepest cracks to their edges
  const hot = smoothstep(mix(float(0.75), float(0.24), heat), 1.05, deep).mul(heat.mul(1.05).add(0.1)).mul(stir) as Float;
  // From far away the cracks are thinner than a pixel. What the eye still gets is the light round them, so that its heat can be read across the whole fight
  const far = smoothstep(18, 85, length(positionWorld.sub(cameraPosition))), round = smoothstep(0.06, 0.42, texture(source.roughnessMap!).level(float(4.5)).b);
  const bloom = glowing(heat.mul(1.1).mul(stir) as Float).mul(round).mul(far).mul(4.5) as Vec3;
  const own = material.emissiveNode as Vec3 | null, light = glowing(hot).mul(3).add(bloom) as Vec3;
  material.emissiveNode = own ? own.add(light) : light;
}

/** The same for the veins of the wings, which only show when it is hot. */
export function kindleWings(material: THREE.MeshStandardNodeMaterial, source: THREE.MeshStandardMaterial, hearth: Hearth): void {
  const { heat, stir } = heatOf(hearth), vein = texture(source.roughnessMap!).r as unknown as Float, p = place();
  const reach = smoothstep(6.5, 1, p.x.abs().add(heat.oneMinus().mul(3.5)));
  const hot = smoothstep(0.3, 0.95, vein).mul(reach).mul(heat).mul(stir).mul(0.8) as Float;
  const own = material.emissiveNode as Vec3 | null, light = glowing(hot).mul(2.4) as Vec3;
  material.emissiveNode = own ? own.add(light) : light;
}
