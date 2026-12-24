import * as THREE from 'three/webgpu';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  abs, attribute, cameraPosition, float, length, mix, mx_noise_float, normalize, normalWorldGeometry, positionWorld, pow, smoothstep, texture, uniform, uv, vec2, vec3,
} from 'three/tsl';
import { loadTexture } from '../rendering/ktx2';
import { SHADOW_ONLY_LAYER } from '../rendering/atmosphere';
import { swatch } from '../rendering/looks';
import type { Collider } from '../physics/collider';
import type { Thermal } from '../physics/wind';
import { fbm, noise3, rng } from '../world/noise';
import { solidMesh } from './figures';

/** A corner of the world with its own level axes. x and z are flat, y is up. */
export class Site {
  private readonly x: THREE.Vector3;
  private readonly z: THREE.Vector3;
  readonly matrix = new THREE.Matrix4();

  /** turn is the direction of the site's z axis, as a heading: 0 is the world's +z. */
  constructor(readonly origin: THREE.Vector3, readonly turn: number) {
    this.z = new THREE.Vector3(Math.sin(turn), 0, Math.cos(turn));
    this.x = new THREE.Vector3(Math.cos(turn), 0, -Math.sin(turn));
    this.matrix.makeRotationY(turn).setPosition(origin);
  }

  at(x: number, y: number, z: number): THREE.Vector3 {
    return this.origin.clone().addScaledVector(this.x, x).addScaledVector(this.z, z).setY(this.origin.y + y);
  }

  /** The other way round. */
  local(p: { x: number; y: number; z: number }, out = new THREE.Vector3()): THREE.Vector3 {
    const dx = p.x - this.origin.x, dz = p.z - this.origin.z;
    return out.set(dx * this.x.x + dz * this.x.z, p.y - this.origin.y, dx * this.z.x + dz * this.z.z);
  }
}

let rock: Promise<THREE.MeshStandardNodeMaterial> | undefined;
/** Wet basalt with moss on top, and Lumen-Moss that glows where the vertex colour says so. */
function rockMaterial(): Promise<THREE.MeshStandardNodeMaterial> {
  return rock ??= (async () => {
    const [stone, turf] = await Promise.all([loadTexture('terrain_rock_colour'), loadTexture('terrain_turf')]);
    const n = normalWorldGeometry, w = pow(abs(n), vec3(4));
    const p = positionWorld.div(9);
    const sides = texture(stone, vec2(p.z, p.y.negate())).rgb.mul(w.x).add(texture(stone, p.xz).rgb.mul(w.y)).add(texture(stone, vec2(p.x, p.y.negate())).rgb.mul(w.z)).div(w.x.add(w.y).add(w.z));
    const speck = mx_noise_float(positionWorld.mul(2.1));
    const moss = smoothstep(0.45, 0.8, n.y.add(speck.mul(0.3)).add(mx_noise_float(positionWorld.mul(0.45)).mul(0.35)));
    const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
    const green = texture(turf, positionWorld.xz.div(5)).rgb.mul(0.9);
    material.colorNode = mix(sides.mul(float(0.8).add(speck.mul(0.2))), green, moss.mul(0.8));
    const glow = attribute<'float'>('glow', 'float');
    const specks = smoothstep(0.25, 0.62, mx_noise_float(positionWorld.mul(3.7)).add(mx_noise_float(positionWorld.mul(11)).mul(0.5)));
    material.emissiveNode = vec3(0.05, 0.62, 0.52).mul(glow.mul(specks.mul(0.34).add(0.03)));
    return material;
  })();
}

/** Marks geometry as something to stand on and bump into. See solidsIn(). */
const SOLID = 'solid';

/** A slab of rock with a level top at y = 0, given as the footprint's middle, size and thickness. glow: 0..1 at a point. */
function slab([cx, cz]: [number, number], [w, d]: [number, number], thick: number, seed: number, glow: (x: number, z: number) => number): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(w, thick, d, Math.ceil(w / 0.9), Math.ceil(thick / 0.8), Math.ceil(d / 0.9));
  box.deleteAttribute('uv');
  box.deleteAttribute('normal');
  const g = mergeVertices(box);
  const p = g.attributes.position!;
  const light = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i) - thick / 2, z = p.getZ(i);
    const under = -y / thick;
    // Ragged edges, and an underside that narrows like a broken shelf
    const ragged = 1 + fbm(x * 0.35 + cx, under * 2, z * 0.35 + cz, seed) * 0.16 - under * 0.42;
    const px = cx + x * ragged, pz = cz + z * ragged;
    const top = under < 0.01;
    const rim = Math.max(Math.abs(x) / (w / 2), Math.abs(z) / (d / 2));
    const py = top ? noise3(px * 0.6, 0, pz * 0.6, seed) * 0.05 - Math.max(0, rim - 0.93) * 2.4 : y + fbm(px * 0.4, y * 0.4, pz * 0.4, seed + 5) * 1.6;
    p.setXYZ(i, px, py, pz);
    light[i] = glow(px, pz) * (top ? 1 : Math.max(0, 1 - under * 1.4));
  }
  g.setAttribute('glow', new THREE.BufferAttribute(light, 1));
  g.computeVertexNormals();
  return g;
}

/** Little cushions of Lumen-Moss and mushrooms of light, on whatever surface is nearest to random points in a region. */
function lumenMoss(solids: Collider, points: Iterable<THREE.Vector3>, reach: number, size: number): THREE.InstancedMesh {
  const random = rng(77);
  // Moss grows in colonies
  const spots = [...points].flatMap((p) => Array.from({ length: 5 }, () => p.clone().add(new THREE.Vector3(random() - 0.5, (random() - 0.5) * 0.6, random() - 0.5).multiplyScalar(1.3))));
  const helper = new THREE.Object3D(), up = new THREE.Vector3(0, 1, 0), n = new THREE.Vector3();
  const matrices: THREE.Matrix4[] = [];
  const hit = { distance: 0, x: 0, y: 0, z: 0 };
  for (const p of spots) {
    if (!solids.nearest(p, reach, hit) || hit.distance < 0) continue;
    n.set(hit.x, hit.y, hit.z);
    helper.position.copy(p).addScaledVector(n, -hit.distance);
    helper.quaternion.setFromUnitVectors(up, n);
    const s = size * (0.25 + random() ** 3);
    helper.scale.set(s, s * 0.45, s);
    helper.updateMatrix();
    matrices.push(helper.matrix.clone());
  }
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 1 });
  const speck = mx_noise_float(positionWorld.mul(9)).mul(0.5).add(0.5);
  material.colorNode = vec3(0.02, 0.11, 0.09);
  material.emissiveNode = mix(vec3(0, 0.07, 0.065), vec3(0.05, 0.85, 0.7), speck.mul(speck).mul(speck)).mul(0.6);
  const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), material, Math.max(matrices.length, 1));
  matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.count = matrices.length;
  return mesh;
}

/** Driftwood and old shell in a ring. */
function nestRing(radius: number, seed: number): THREE.Mesh {
  const random = rng(seed);
  const pieces: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 46; i++) {
    const a = random() * Math.PI * 2, long = 0.5 + random() * 0.6;
    const g = new THREE.CylinderGeometry(0.018 + random() * 0.02, 0.03 + random() * 0.03, long, 6).toNonIndexed();
    g.rotateX(Math.PI / 2 + (random() - 0.5) * 0.7).rotateY(-a + (random() - 0.5) * 0.9);
    g.translate(Math.cos(a) * radius * (0.88 + random() * 0.24), 0.05 + random() * 0.2, Math.sin(a) * radius * (0.88 + random() * 0.24));
    const c = new THREE.Color(random() < 0.25 ? 0x9a8f7c : 0x4a3a2a).multiplyScalar(0.7 + random() * 0.5);
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: g.attributes.position!.count }, () => [c.r, c.g, c.b]).flat(), 3));
    pieces.push(g);
  }
  return solidMesh(pieces);
}

export interface Set { object: THREE.Group; site: Site; update(time: number): void }

/** Everything in a set that stops people and gliders. */
export function solidsIn(set: Set): { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] {
  const out: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] = [];
  set.object.updateMatrixWorld(true);
  set.object.traverse((node) => { if (node.userData[SOLID]) out.push({ geometry: (node as THREE.Mesh).geometry, matrix: node.matrixWorld }); });
  return out;
}

/**
 * The nest ledge under the sea arch beside Skarhold. x runs along the cliff, from the landing (-37) over a path and an
 * 8 m gap to the nest (NEST); z points out into the open air. The arch itself is the back wall and the roof.
 */
export const NEST = { x: 26, z: 4 };
export const GAP = { from: -1.5, to: 6.5 };
export const LANDING = { x: -37, z: 5 };

export async function buildLedge(site: Site): Promise<Set> {
  const object = new THREE.Group();
  object.applyMatrix4(site.matrix);
  const near = (x: number, z: number, r: number) => (px: number, pz: number) => Math.max(0, 1 - Math.hypot(px - x, pz - z) / r);
  const glowAt = (x: number, z: number) => Math.min(1, near(NEST.x, NEST.z - 5, 16)(x, z) + 0.6 * near(-37, -4, 14)(x, z) + 0.35 * near(-10, 0, 9)(x, z) + 0.12);
  const parts = [
    slab([LANDING.x, LANDING.z], [28, 26], 7, 3, glowAt),
    slab([-13, 1.4], [24.5, 7.4], 4, 8, glowAt),
    slab([24, 1.5], [36.5, 27], 8, 21, glowAt),
  ];
  const ledge = new THREE.Mesh(mergeGeometries(parts), await rockMaterial());
  ledge.receiveShadow = true;
  ledge.userData[SOLID] = true;
  const nest = nestRing(0.85, 5);
  nest.position.set(NEST.x, 0, NEST.z);
  object.add(ledge, nest);
  return { object, site, update: () => undefined };
}

/** Sown once the whole collider exists. */
export function sowLedge(set: Set, solids: Collider): void {
  const random = rng(12);
  const points = Array.from({ length: 420 }, (_, i) => {
    const inner = i % 3 > 0;
    const x = inner ? 8 + random() * 34 : -48 + random() * 54;
    return set.site.at(x, 0.1 + random() ** 2 * 7, -9 + random() * (inner ? 11 : 8));
  });
  const moss = lumenMoss(solids, points, 2.4, 0.22);
  // Placed in world metres, so take the set's own place out again
  moss.applyMatrix4(set.object.matrixWorld.clone().invert());
  set.object.add(moss);
}

/** The Under-Fall Grotto: a closed cave whose far end (-z) is the back of the waterfall. */
export const CAVE = { x: 8.5, y: 6.2, z: 9 };

export async function buildGrotto(site: Site): Promise<Set> {
  const object = new THREE.Group();
  object.applyMatrix4(site.matrix);
  const ball = new THREE.IcosahedronGeometry(1, 28);
  for (const name of ['uv', 'normal']) ball.deleteAttribute(name);
  const g = mergeVertices(ball);
  const p = g.attributes.position!;
  const light = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const k = 1 + fbm(x * 2.2, y * 2.2, z * 2.2, 9) * 0.42 + Math.abs(fbm(x * 6, y * 3, z * 6, 4)) * 0.1;
    const py = y * CAVE.y * k;
    const floor = noise3(x * 5, 0, z * 5, 6) * 0.05;
    p.setXYZ(i, x * CAVE.x * k, Math.max(py, floor), z * CAVE.z * k);
    light[i] = py > 0.2 ? Math.max(0, fbm(x * 3, y * 3, z * 3, 31) * 2.2) + 0.1 : 0.06;
  }
  // Seen from inside
  const index = g.index!;
  for (let i = 0; i < index.count; i += 3) { const a = index.getX(i); index.setX(i, index.getX(i + 1)); index.setX(i + 1, a); }
  g.setAttribute('glow', new THREE.BufferAttribute(light, 1));
  g.computeVertexNormals();
  const cave = new THREE.Mesh(g, await rockMaterial());
  cave.receiveShadow = true;
  cave.userData[SOLID] = true;
  // Keeps the sun out
  const shade = new THREE.Mesh(g, new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
  shade.scale.setScalar(1.08);
  shade.castShadow = true;
  shade.layers.set(SHADOW_ONLY_LAYER);

  const time = uniform(0);
  const water = new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide });
  const u = uv();
  const strand = (across: number, speed: number, seed: number) => mx_noise_float(vec3(u.x.mul(across), u.y.mul(2.2).add(time.mul(speed)), seed)).mul(0.5).add(0.5);
  const body = strand(9, 1.5, 1).mul(0.55).add(strand(28, 2.6, 5).mul(0.45));
  water.colorNode = mix(vec3(0.14, 0.42, 0.46), vec3(0.95, 1.1, 1.02), body.mul(body)).mul(u.y.mul(0.5).add(0.62));
  water.opacityNode = smoothstep(0, 0.12, u.x.add(body.mul(0.05))).mul(smoothstep(0, 0.12, float(1).sub(u.x).add(body.mul(0.05))));
  const fall = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 6, 1, 1), water);
  fall.position.set(0, 2.7, -CAVE.z * 0.74);

  const pool = new THREE.MeshStandardNodeMaterial({ transparent: true, roughness: 0.12, metalness: 0 });
  const from = length(uv().sub(0.5)).mul(2);
  const wave = mx_noise_float(vec3(positionWorld.xz.mul(1.8), time.mul(0.8)));
  pool.colorNode = mix(vec3(0.02, 0.16, 0.16), vec3(0.5, 0.75, 0.72), smoothstep(0.35, 0.7, wave.add(smoothstep(0.75, 0.2, from).mul(0.2))));
  pool.emissiveNode = vec3(0.01, 0.1, 0.09);
  pool.opacityNode = smoothstep(1, 0.8, from).mul(0.92);
  const basin = new THREE.Mesh(new THREE.CircleGeometry(1, 40), pool);
  basin.rotation.x = -Math.PI / 2;
  basin.scale.set(4.6, 2.9, 1);
  basin.position.set(0, 0.075, -CAVE.z * 0.62);

  const nest = nestRing(0.8, 17);
  object.add(cave, shade, fall, basin, nest);
  return { object, site, update: (t) => void (time.value = t) };
}

export function sowGrotto(set: Set, solids: Collider): void {
  const random = rng(40);
  const points = Array.from({ length: 300 }, () => {
    const a = random() * Math.PI * 2, r = 0.72 + random() * 0.2;
    return set.site.at(Math.cos(a) * CAVE.x * r, 0.15 + random() ** 2 * 4, Math.sin(a) * CAVE.z * r);
  });
  const moss = lumenMoss(solids, points, 2.2, 0.11);
  moss.applyMatrix4(set.object.matrixWorld.clone().invert());
  set.object.add(moss);
}

/** Warm rising air that can be seen: pale streaks climbing in a wide column. */
export function updraftColumns(thermals: readonly Thermal[]): { object: THREE.Object3D; update(time: number): void } {
  const time = uniform(0);
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const u = uv();
  const streak = mx_noise_float(vec3(u.x.mul(34), u.y.mul(5).sub(time.mul(0.55)), 2));
  const wide = mx_noise_float(vec3(u.x.mul(11), u.y.mul(3).sub(time.mul(0.35)), 7)).mul(0.5).add(0.5);
  const ends = smoothstep(0, 0.2, u.y).mul(smoothstep(0, 0.25, float(1).sub(u.y)));
  // Softer where the column is seen edge on, and close to the camera
  const face = abs(normalWorldGeometry.dot(normalize(positionWorld.sub(cameraPosition))));
  const near = smoothstep(4, 30, length(positionWorld.sub(cameraPosition)));
  material.colorNode = vec3(1, 0.8, 0.46);
  material.opacityNode = smoothstep(0.05, 0.75, streak).mul(wide).mul(ends).mul(smoothstep(0, 0.4, face)).mul(near).mul(0.4);
  const pieces = thermals.flatMap(({ x, z, radius, low, high }) => [0.75, 0.42].map((k) =>
    new THREE.CylinderGeometry(radius * k * 1.1, radius * k * 0.85, high - low, 40, 1, true).translate(x, (high + low) / 2, z)));
  const object = new THREE.Mesh(mergeGeometries(pieces), material);
  object.frustumCulled = false;
  object.renderOrder = 4;
  return { object, update: (t) => void (time.value = t) };
}

/** Short-lived glowing chips: torch sparks and static. One draw call for all of them. */
export class Sparks extends THREE.InstancedMesh {
  private readonly bits: { at: THREE.Vector3; way: THREE.Vector3; left: number; life: number; size: number }[] = [];
  private next = 0;
  private readonly helper = new THREE.Object3D();

  constructor(private readonly room = 160) {
    super(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), room);
    this.frustumCulled = false;
    this.helper.scale.setScalar(0);
    this.helper.updateMatrix();
    const none = new THREE.Color(0);
    for (let i = 0; i < room; i++) {
      this.bits.push({ at: new THREE.Vector3(), way: new THREE.Vector3(), left: 0, life: 1, size: 0 });
      this.setMatrixAt(i, this.helper.matrix);
      this.setColorAt(i, none);
    }
    this.count = 0;
  }

  /** Throw n chips from a point. way is where most of them go, spread how far they stray, both in m/s. */
  throw(n: number, at: THREE.Vector3, way: THREE.Vector3, spread: number, colour: THREE.Color, life = 0.6, size = 0.03): void {
    for (let k = 0; k < n; k++) {
      const i = this.next++ % this.room, b = this.bits[i]!;
      b.at.copy(at);
      b.way.copy(way).add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).multiplyScalar(spread * 2));
      b.left = b.life = life * (0.5 + Math.random() * 0.7);
      b.size = size * (0.5 + Math.random());
      this.setColorAt(i, colour);
    }
    this.instanceColor!.needsUpdate = true;
  }

  update(dt: number): void {
    let last = 0;
    this.bits.forEach((b, i) => {
      if (b.left <= 0 && !b.size) return;
      b.left -= dt;
      b.way.y -= 6 * dt;
      b.way.multiplyScalar(Math.exp(-1.6 * dt));
      b.at.addScaledVector(b.way, dt);
      if (b.left <= 0) b.size = 0;
      this.helper.position.copy(b.at);
      this.helper.scale.setScalar(Math.max(b.left / b.life, 0) * b.size);
      this.helper.updateMatrix();
      this.setMatrixAt(i, this.helper.matrix);
      last = i + 1;
    });
    this.count = last;
    this.visible = last > 0;
    this.instanceMatrix.needsUpdate = true;
  }
}

export const TURQUOISE = swatch('biolum_turquoise');
