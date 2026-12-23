import * as THREE from 'three/webgpu';
import { swatch } from '../rendering/looks';
import { fbm, rng } from './noise';
import { ZONES } from './zones';

/**
 * Milestone 1 blockout of the five zones: right place, right scale, rough shape.
 * Milestone 2's Blender kits replace these meshes. No village, plants or waterfalls yet.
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

const seaStack = (seed: number) =>
  finish(lathe([[0.62, -0.1], [0.58, 0.1], [0.47, 0.4], [0.44, 0.75], [0.38, 0.95], [0.2, 1.0], [0, 1.01]], 24, 28), seed, 0.17, 2.6, swatch('basalt_wet'), swatch('moss'));

const floatingIsle = (seed: number) =>
  finish(lathe([[0, -1.1], [0.14, -0.98], [0.26, -0.66], [0.5, -0.5], [0.58, -0.24], [0.78, -0.14], [0.8, -0.02], [0.78, 0.07], [0.45, 0.13], [0, 0.15]], 24, 32), seed, 0.17, 2.2, swatch('basalt_dry'), swatch('moss'));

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
  const rock = rockMaterial(0.82);
  const wetRock = rockMaterial(0.8);
  const stone = rockMaterial(0.85);
  const random = rng(7);

  const instances = (geometry: THREE.BufferGeometry, material: THREE.Material, items: { at: Vec3; size: Vec3; turn?: number }[]) => {
    const mesh = new THREE.InstancedMesh(geometry, material, items.length);
    const dummy = new THREE.Object3D();
    items.forEach(({ at, size, turn }, i) => {
      dummy.position.set(...at);
      dummy.scale.set(...size);
      dummy.rotation.y = turn ?? random() * Math.PI * 2;
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.castShadow = mesh.receiveShadow = true;
    world.add(mesh);
  };
  const place = (geometry: THREE.BufferGeometry, material: THREE.Material, at: Vec3, turn = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...at);
    mesh.rotation.y = turn;
    mesh.castShadow = mesh.receiveShadow = true;
    world.add(mesh);
  };
  const arch = (span: number, thickness: number, seed: number, rise = 0.72) =>
    finish(new THREE.TorusGeometry(span / 2, thickness, 22, 72, Math.PI).scale(1, rise, 1.5), seed, thickness * 0.75, 1.1 / thickness, swatch('basalt_dry'), swatch('moss'));

  // Zone A: a canyon of sea stacks with a clear flight lane down the middle.
  const [ax, az] = ZONES.cloudsea.centre;
  const stacks: { at: Vec3; size: Vec3 }[][] = [[], []];
  for (let i = 0; i < 11; i++) {
    for (const side of [-1, 1]) {
      const height = 170 + random() * 210;
      const width = 150 + random() * 130;
      const gap = 105 + width * 0.62 + random() * 45;
      stacks[i % 2]!.push({ at: [ax + side * gap, 0, az + 620 - i * 150 + random() * 50], size: [width, height, width] });
    }
  }
  for (let i = 0; i < 22; i++) {
    const angle = random() * Math.PI * 2;
    const radius = 750 + random() * 1300;
    const width = 60 + random() * 150;
    stacks[i % 2]!.push({ at: [ax + Math.cos(angle) * radius, 0, az + Math.sin(angle) * radius * 0.7], size: [width, 90 + random() * 260, width] });
  }

  // Zone B: Skarhold's spires, tall enough to carry the village from 250 m to 850 m.
  const [bx, bz] = ZONES.skarhold.centre;
  stacks[0]!.push(
    { at: [bx - 180, 0, bz - 40], size: [560, 840, 520] },
    { at: [bx + 190, 0, bz - 330], size: [380, 700, 380] },
    { at: [bx + 420, 0, bz + 60], size: [210, 470, 210] },
  );
  stacks[1]!.push(
    { at: [bx - 330, 0, bz + 430], size: [420, 620, 420] },
    { at: [bx + 620, 0, bz - 420], size: [230, 560, 230] },
    { at: [bx + 900, 0, bz - 120], size: [130, 300, 130] },
  );
  place(arch(330, 42, 41, 2.3), rock, [bx + 330, -20, bz + 330], 0.5);
  stacks.forEach((items, i) => instances(seaStack(100 + i), wetRock, items));

  // Zone C: floating isles joined by sky arches.
  const [cx, cz] = ZONES.arches.centre;
  const isles: { at: Vec3; size: Vec3 }[][] = [
    [
      { at: [cx - 430, 1040, cz - 40], size: [330, 420, 330] },
      { at: [cx + 40, 1210, cz - 900], size: [260, 330, 260] },
    ],
    [{ at: [cx + 430, 1000, cz + 20], size: [310, 400, 310] }],
  ];
  for (let i = 0; i < 16; i++) {
    const size = 45 + random() * 120;
    // Skip the southern quarter so nothing hangs in front of the hero arch.
    const angle = Math.PI * (0.75 + random() * 1.5);
    const radius = 520 + random() * 850;
    isles[i % 2]!.push({ at: [cx + Math.cos(angle) * radius, 720 + random() * 720, cz - 350 + Math.sin(angle) * radius * 0.7], size: [size, size * 1.5, size] });
  }
  place(arch(780, 62, 51), rock, [cx, 1000, cz - 20], 0.06);
  place(arch(520, 40, 52), rock, [cx - 260, 1120, cz - 620], -0.5);

  // Zone D: three interlocking rings (the bible's count; plate 12 shows two) with rim isles.
  const [dx, dz] = ZONES.academy.centre;
  const ring = (radius: number, seed: number) =>
    finish(new THREE.TorusGeometry(radius, 30, 14, 128).scale(1, 1, 1.9), seed, 5, 0.03, swatch('ring_limestone'), null);
  place(ring(330, 61), stone, [dx - 235, 1700, dz], 0.42);
  place(ring(330, 62), stone, [dx + 235, 1700, dz], -0.42);
  place(ring(270, 63), stone, [dx, 1700, dz], 0);
  isles[0]!.push({ at: [dx - 520, 1560, dz + 260], size: [260, 250, 260] }, { at: [dx, 1500, dz - 330], size: [420, 330, 420] });
  isles[1]!.push({ at: [dx + 520, 1560, dz + 260], size: [260, 250, 260] });

  // Zone E: ice-choked peaks around one dormant Wind-Beacon.
  const [ex, ez] = ZONES.crown.centre;
  isles[1]!.push(
    { at: [ex, 2130, ez], size: [190, 210, 190] },
    { at: [ex - 620, 2080, ez - 420], size: [210, 260, 210] },
    { at: [ex + 680, 2060, ez - 700], size: [240, 260, 240] },
  );
  const beacon = lathe([[44, -10], [36, 40], [27, 130], [23, 210], [30, 222], [30, 240], [22, 246], [0, 247]], 40, 16);
  place(finish(beacon, 71, 3, 0.05, swatch('ring_limestone'), null), stone, [ex, 2155, ez]);

  isles.forEach((items, i) => instances(floatingIsle(200 + i), rock, items));
  return world;
}
