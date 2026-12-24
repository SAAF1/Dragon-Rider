import * as THREE from 'three/webgpu';
import { fbm } from '../world/noise';

/** Alpha-in-vertex-colour disc that Milestone 4 replaces with ray-marched clouds. */
export function makeCloudDeck(radius: number, seed: number): THREE.BufferGeometry {
  const size = 100;
  const geometry = new THREE.PlaneGeometry(radius * 2, radius * 2, size, size).rotateX(-Math.PI / 2);
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const alpha = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const billow = 1 - Math.abs(fbm(x / 420, 0, z / 420, seed, 5)) * 2.4;
    pos.setY(i, billow * 95 + fbm(x / 1100, 0, z / 1100, seed + 3) * 120);
    const rim = 1 - THREE.MathUtils.smoothstep(Math.hypot(x, z) / radius, 0.55, 0.98);
    alpha.fill(rim * THREE.MathUtils.clamp(0.72 + billow * 0.35, 0, 0.97), i * 3, i * 3 + 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(alpha, 3));
  geometry.computeVertexNormals();
  return geometry;
}
