import * as THREE from 'three/webgpu';
import { cameraPosition, dot, float, length, max, mix, normalize, normalWorld, output, positionWorld, pow, reflect, smoothstep, texture, uv, vec2, vec3, vec4 } from 'three/tsl';
import { LIGHT } from '../light/surroundings';

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** Where the eye lies on the picture that faces.py paints: its middle, how far 90 degrees from the pupil reach, and the strip of teeth, gums and tongue below. */
const MIDDLE = [0.5, 0.55] as const, STRIP = 0.09;

/**
 * A person's eyeball, with teeth, gums and tongue on the same picture. The cornea is a clear, wet dome over the iris: it mirrors a window of
 * sky, without which an eye looks dead, and light that comes in on one side gathers in the iris on the other.
 */
export function humanEyeMaterial(source: THREE.MeshStandardMaterial): THREE.Material {
  source.map!.anisotropy = 8;
  const material = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.4, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06 });
  material.name = source.name;
  const at = vec2(uv().x, uv().y.oneMinus()); // the file counts from the top
  const eye = smoothstep(STRIP + 0.005, STRIP + 0.012, at.y) as unknown as Float;
  const paint = texture(source.map!).rgb as unknown as Vec3;
  const from = length(at.sub(vec2(...MIDDLE)));
  const iris = smoothstep(0.145, 0.125, from).mul(eye) as unknown as Float;
  const toCamera = normalize(cameraPosition.sub(positionWorld)) as Vec3;
  const up = vec3(0, 1, 0) as unknown as Vec3;
  const right = normalize(up.cross(toCamera));
  const window = normalize(toCamera.add(up.mul(0.8)).sub(right.mul(0.55)));
  const mirrored = reflect(toCamera.negate(), normalWorld) as Vec3;
  const glint = smoothstep(0.972, 0.988, dot(mirrored, window)) as unknown as Float;
  const second = smoothstep(0.990, 0.997, dot(mirrored, normalize(toCamera.sub(up.mul(0.35)).add(right.mul(0.5))))).mul(0.12);
  const sky = LIGHT.fill(positionWorld, up);
  const across = pow(max(dot(normalWorld, normalize(toCamera.sub(window.mul(0.75)))), 0), 3);
  // Inside the mouth the picture is lit less the further back it lies: faces.py keeps that in the height on the strip
  const light = mix(at.y.sub(0.008).div(0.066).clamp(0, 1), float(1), eye) as unknown as Float;
  material.colorNode = paint.mul(mix(float(1), across.mul(0.7).add(1.05), iris)).mul(light);
  material.outputNode = vec4(output.rgb.mul(light), output.a); // the mirrored sky does not reach in there either
  material.roughnessNode = mix(float(0.42), float(0.38), eye);
  material.clearcoatNode = eye.mul(0.6).add(0.35).mul(light.mul(light));
  material.emissiveNode = sky.mul(glint.add(second).mul(1.5)).mul(eye).add(paint.mul(sky).mul(across.mul(0.35)).mul(iris));
  return material;
}

/** The shade that the upper lid and its lashes throw on the ball: a strip that hangs on the lids and fades out. */
export function lidShadeMaterial(source: THREE.Material): THREE.Material {
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
  material.name = source.name;
  // The picture keeps in its alpha how much of the light is sun (surroundings.ts). The strip only dims that, like the light itself: were its own
  // cover added, a shaded eye would count as sunlit wherever the strip lies, and get a black band with a hard edge
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.SrcAlphaFactor;
  material.blendDst = THREE.OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  material.colorNode = vec3(0.012, 0.005, 0.004);
  material.opacityNode = uv().x.mul(uv().x.mul(0.5).add(0.5)).mul(0.66);
  return material;
}
