import * as THREE from 'three/webgpu';
import { swatch } from '../rendering/looks';
import { fbm } from './noise';
import { ZONES } from './zones';

/**
 * What is left of the Milestone 1 blockout: the academy's rings and the Wind-Beacon, until their kits arrive.
 * Natural terrain is in terrain.ts.
 */

type Vec3 = [number, number, number];

/** Push vertices outwards by noise, then colour by slope: moss on top, rock on the sides. */
function finish(geometry: THREE.BufferGeometry, seed: number, amount: number, scale: number, rock: string, top: string | null) {
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  geometry.computeVertexNormals();
  weldSeam(geometry); // Before displacement too, or the two sides of a seam move apart and leave a crack.
  const normals = (geometry.attributes.normal as THREE.BufferAttribute).clone();
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(normals, i);
    const strata = Math.round(p.y * scale * 5) / 5;
    const d = (fbm(p.x * scale, strata, p.z * scale, seed) * 1.3 + fbm(p.x * scale * 4, p.y * scale * 2, p.z * scale * 4, seed + 9) * 0.35) * amount;
    pos.setXYZ(i, p.x + n.x * d, p.y + n.y * d * 0.4, p.z + n.z * d);
  }
  geometry.computeVertexNormals();
  weldSeam(geometry);

  const rockColour = new THREE.Color(rock);
  // The moss swatch was measured in shade, so it is lifted to work as a surface colour.
  const topColour = new THREE.Color(top ?? rock).multiplyScalar(2.2);
  const out = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  const normal = geometry.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const patch = fbm(p.x * scale * 3, p.y * scale * 3, p.z * scale * 3, seed + 5);
    const mossy = top ? THREE.MathUtils.smoothstep(normal.getY(i) + patch * 0.5, 0.4, 0.75) : 0;
    c.copy(rockColour).multiplyScalar(1.1 + patch * 0.8).lerp(topColour, mossy).toArray(out, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(out, 3));
  return geometry;
}

/** Vertices that share a position on a UV seam get one shared normal, which hides the seam. */
export function weldSeam(geometry: THREE.BufferGeometry): void {
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const normal = geometry.attributes.normal as THREE.BufferAttribute;
  const sums = new Map<string, THREE.Vector3>();
  // Math.round, not toFixed: toFixed keeps the sign of zero, so -0.00 and 0.00 would not match.
  const snap = (v: number) => Math.round(v * 1000) + 0;
  const keyOf = (i: number) => [snap(pos.getX(i)), snap(pos.getY(i)), snap(pos.getZ(i))].join();
  for (let i = 0; i < pos.count; i++) {
    const sum = sums.get(keyOf(i)) ?? new THREE.Vector3();
    sums.set(keyOf(i), sum.add(new THREE.Vector3().fromBufferAttribute(normal, i)));
  }
  for (let i = 0; i < pos.count; i++) {
    const v = sums.get(keyOf(i))!.clone().normalize();
    normal.setXYZ(i, v.x, v.y, v.z);
  }
}

/** A body of revolution from (radius, height) pairs, bottom to top, both ends closed. */
function lathe(profile: [number, number][], rows: number, columns: number): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(profile.map(([r, y]) => new THREE.Vector3(r, y, 0)), false, 'centripetal');
  const points = curve.getPoints(rows).map((v) => new THREE.Vector2(Math.max(v.x, 0), v.y));
  return new THREE.LatheGeometry(points, columns);
}

function rockMaterial(roughness: number): THREE.MeshStandardNodeMaterial {
  return new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness });
}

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

export function buildGreybox(): THREE.Group {
  const world = new THREE.Group();
  const stone = rockMaterial(0.85);

  const place = (geometry: THREE.BufferGeometry, material: THREE.Material, at: Vec3, turn = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...at);
    mesh.rotation.y = turn;
    mesh.castShadow = mesh.receiveShadow = true;
    world.add(mesh);
  };
  // Zone D: three interlocking rings (the bible's count; plate 12 shows two).
  const [dx, dz] = ZONES.academy.centre;
  const ring = (radius: number, seed: number) =>
    finish(new THREE.TorusGeometry(radius, 30, 14, 128).scale(1, 1, 1.9), seed, 5, 0.03, swatch('ring_limestone'), null);
  place(ring(330, 61), stone, [dx - 235, 1700, dz], 0.42);
  place(ring(330, 62), stone, [dx + 235, 1700, dz], -0.42);
  place(ring(270, 63), stone, [dx, 1700, dz], 0);

  // Zone E: one dormant Wind-Beacon.
  const [ex, ez] = ZONES.crown.centre;
  const beacon = lathe([[44, -10], [36, 40], [27, 130], [23, 210], [30, 222], [30, 240], [22, 246], [0, 247]], 40, 16);
  place(finish(beacon, 71, 3, 0.05, swatch('ring_limestone'), null), stone, [ex, 2155, ez]);

  return world;
}
