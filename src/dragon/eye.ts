import * as THREE from 'three/webgpu';
import { cameraPosition, dot, float, max, mix, normalize, normalWorld, positionWorld, pow, reflect, smoothstep, texture, uv, vec3 } from 'three/tsl';
import { LIGHT } from '../light/surroundings';

type Vec3 = THREE.Node<'vec3'>;

/**
 * A living eye, and the wet inside of the mouth beside it on the same picture. The cornea mirrors the brightest part of the sky, wherever
 * that is hidden: without a glint an eye looks dead. Light that enters on one side gathers in the iris on the other.
 */
export function eyeMaterial(source: THREE.MeshStandardMaterial): THREE.Material {
  source.map!.anisotropy = 8;
  const material = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.32, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04 });
  material.userData.hero = true;
  const paint = texture(source.map!).rgb as unknown as Vec3;
  const toCamera = normalize(cameraPosition.sub(positionWorld)) as Vec3;
  const up = vec3(0, 1, 0);
  // The window or sky that lights the scene, seen from here a little above and to the side of whoever looks
  const right = normalize(up.cross(toCamera));
  const window = normalize(toCamera.add(up.mul(0.95)).sub(right.mul(0.55)));
  const mirrored = reflect(toCamera.negate(), normalWorld) as Vec3;
  const glint = smoothstep(0.955, 0.985, dot(mirrored, window)).add(smoothstep(0.985, 0.995, dot(mirrored, normalize(toCamera.sub(up.mul(0.4)).add(right.mul(0.5))))).mul(0.18));
  const sky = LIGHT.fill(positionWorld, up as unknown as Vec3);
  const across = pow(max(dot(normalWorld, normalize(toCamera.sub(window.mul(0.75)))), 0), 3);
  // Gums, tongue and teeth are painted in the two lower corners
  const eye = smoothstep(0.075, 0.085, uv().y).max(smoothstep(0.075, 0.085, uv().x).mul(smoothstep(0.925, 0.915, uv().x))) as unknown as THREE.Node<'float'>;
  material.colorNode = paint.mul(mix(float(0.7), mix(float(0.9), float(1.5), across), eye));
  material.roughnessNode = mix(float(0.55), float(0.32), eye);
  material.clearcoatNode = eye.mul(0.85).add(0.15);
  material.emissiveNode = sky.mul(glint.mul(2.6)).add(paint.mul(sky).mul(across.mul(0.5).add(0.12))).mul(eye);
  return material;
}
