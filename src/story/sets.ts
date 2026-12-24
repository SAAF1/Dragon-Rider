import * as THREE from 'three/webgpu';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  abs, attribute, cameraPosition, float, length, mix, mx_noise_float, normalize, normalWorldGeometry, positionWorld, pow, smoothstep, texture, transformNormalToView, uniform, uv, vec2, vec3,
} from 'three/tsl';
import { loadTexture } from '../rendering/ktx2';
import { SHADOW_ONLY_LAYER } from '../rendering/atmosphere';
import { swatch } from '../rendering/looks';
import type { Collider } from '../physics/collider';
import type { Jet, Thermal } from '../physics/wind';
import { AIR } from '../light/worldField';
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
    const [stone, relief, fine, turf] = await Promise.all(['terrain_rock_colour', 'terrain_rock_normal', 'terrain_grain', 'terrain_turf'].map(loadTexture)) as [THREE.Texture, THREE.Texture, THREE.Texture, THREE.Texture];
    const n = normalWorldGeometry, sharp = pow(abs(n), vec3(4)), w = sharp.div(sharp.x.add(sharp.y).add(sharp.z));
    /** Laid on along the three world axes. push leans the normal the way the relief does. */
    const lay = (map: THREE.Texture, metres: number) => {
      const p = positionWorld.div(metres);
      const x = texture(map, vec2(p.z, p.y.negate())), y = texture(map, p.xz), z = texture(map, vec2(p.x, p.y.negate()));
      const lean = (t: typeof x) => t.xy.mul(2).sub(1), [lx, ly, lz] = [lean(x), lean(y), lean(z)];
      return {
        value: x.mul(w.x).add(y.mul(w.y)).add(z.mul(w.z)),
        push: vec3(0, lx.y, lx.x).mul(w.x).add(vec3(ly.x, 0, ly.y.negate()).mul(w.y)).add(vec3(lz.x, lz.y, 0).mul(w.z)),
      };
    };
    const broad = lay(stone, 7), bumps = lay(relief, 7), grain = lay(fine, 2.3);
    const wide = mx_noise_float(positionWorld.mul(0.33)), mid = mx_noise_float(positionWorld.mul(1.3));
    const speckle = grain.value.b.mul(0.7).add(0.62);
    const rockFace = broad.value.rgb.mul(speckle).mul(vec3(0.82, 0.86, 0.9));
    // Moss fills the hollows of level ground and leaves worn stone between
    const moss = smoothstep(0.5, 0.78, n.y.mul(0.86).add(wide.mul(0.3)).add(mid.mul(0.16)).add(grain.value.b.sub(0.5).mul(0.5)).sub(bumps.push.y.abs().mul(0.1)));
    const blades = texture(turf, positionWorld.xz.div(2.6)).rgb.mul(0.65).add(texture(turf, positionWorld.zx.div(0.9)).rgb.mul(0.75));
    const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
    material.colorNode = mix(rockFace, blades.mul(vec3(0.4, 0.55, 0.44)), moss.mul(0.88));
    // Bare stone here never quite dries
    material.roughnessNode = mix(float(0.42).add(grain.value.b.mul(0.35)), float(0.95), moss);
    const push = bumps.push.mul(1.1).mul(mix(float(1), float(0.35), moss)).add(grain.push.mul(mix(float(0.6), float(0.9), moss)));
    material.normalNode = transformNormalToView(normalize(n.add(push)));
    const glow = attribute<'float'>('glow', 'float');
    // Colonies of tiny lights, not patches
    const colony = smoothstep(0.05, 0.6, mid.add(wide.mul(0.6)));
    const dots = smoothstep(0.42, 0.7, mx_noise_float(positionWorld.mul(23)).add(mx_noise_float(positionWorld.mul(9)).mul(0.35)));
    material.emissiveNode = vec3(0.05, 0.75, 0.62).mul(glow.mul(colony.mul(dots.mul(0.9).add(0.03)))).mul(0.55);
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

/** 20 triangles, smoothly shaded: there are thousands of them. */
function cushion(): THREE.BufferGeometry {
  const ball = new THREE.IcosahedronGeometry(1, 0);
  for (const name of ['uv', 'normal']) ball.deleteAttribute(name);
  const smooth = mergeVertices(ball);
  smooth.computeVertexNormals();
  return smooth;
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
  const mesh = new THREE.InstancedMesh(cushion(), material, Math.max(matrices.length, 1));
  matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.count = matrices.length;
  return mesh;
}

/** Driftwood and old shell in a ring. */
function nestRing(radius: number, seed: number): THREE.Mesh {
  const random = rng(seed);
  const pieces: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 84; i++) {
    const a = random() * Math.PI * 2, long = 0.35 + random() ** 2 * 0.75, lean = (random() - 0.5) * 1.1, thick = 0.008 + random() ** 2 * 0.02;
    // Crooked sticks, laid round the ring and woven through each other
    const points = [-0.5, -0.17, 0.17, 0.5].map((t, k) => new THREE.Vector3((random() - 0.5) * 0.09, t * long * lean * 0.5 + (random() - 0.5) * 0.05 + (k === 1 ? 0.03 : 0), t * long));
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 5, thick, 5).toNonIndexed();
    g.rotateY(-a + (random() - 0.5) * 1.1);
    const out = radius * (0.84 + random() * 0.3);
    g.translate(Math.cos(a) * out, 0.03 + random() * 0.2, Math.sin(a) * out);
    const c = new THREE.Color(random() < 0.2 ? 0x7d7365 : 0x3a2c20).multiplyScalar(0.45 + random() * 0.6);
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
    slab([-13, 3.8], [24.5, 11], 4, 8, glowAt),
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
  const moss = lumenMoss(solids, points, 2.4, 0.14);
  // Placed in world metres, so take the set's own place out again
  moss.applyMatrix4(set.object.matrixWorld.clone().invert());
  set.object.add(moss);
}

/** A sheet of falling water, seen from either side. */
function curtain(time: THREE.UniformNode<'float', number>, tall = 1): THREE.Material {
  const water = new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide });
  const u = uv();
  const strand = (across: number, speed: number, seed: number) => mx_noise_float(vec3(u.x.mul(across), u.y.mul(2.2 * tall).add(time.mul(speed)), seed)).mul(0.5).add(0.5);
  const body = strand(9, 1.5, 1).mul(0.55).add(strand(28, 2.6, 5).mul(0.45));
  water.colorNode = mix(vec3(0.14, 0.42, 0.46), vec3(0.95, 1.1, 1.02), body.mul(body)).mul(u.y.mul(0.5).add(0.62)).mul(tall > 1 ? vec3(0.42, 0.36, 0.36) : vec3(1));
  const sides = smoothstep(0, 0.12, u.x.add(body.mul(0.05))).mul(smoothstep(0, 0.12, float(1).sub(u.x).add(body.mul(0.05))));
  water.opacityNode = tall > 1 ? sides.mul(smoothstep(0, 0.1, float(1).sub(u.y))).mul(body.mul(0.7).add(0.25)) : sides;
  return water;
}

/** The ledge outside the grotto, with the fall that hides it. z points away from the cliff. */
export async function buildPorch(site: Site): Promise<Set> {
  const object = new THREE.Group();
  object.applyMatrix4(site.matrix);
  const time = uniform(0);
  const ledge = new THREE.Mesh(slab([0, 3.5], [17, 14], 6, 44, (x, z) => Math.max(0, 1 - Math.hypot(x, z) / 9)), await rockMaterial());
  ledge.receiveShadow = true;
  ledge.userData[SOLID] = true;
  const fall = new THREE.Mesh(new THREE.PlaneGeometry(9, 34), curtain(time, 5));
  fall.position.set(0, 16.5, 2.2);
  object.add(ledge, fall);
  return { object, site, update: (t) => void (time.value = t) };
}

/** A ring of light to fly through, 1 m in radius until it is stretched, facing +z. */
export function gateRing(): THREE.Mesh {
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const u = uv(), run = mx_noise_float(vec3(u.x.mul(24).sub(AIR.time.mul(0.7)), u.y.mul(3), AIR.time.mul(0.3))).mul(0.5).add(0.55);
  material.colorNode = mix(vec3(0.15, 1, 0.85), vec3(1, 0.85, 0.5), run);
  material.opacityNode = smoothstep(0, 0.5, u.y).mul(smoothstep(0, 0.5, float(1).sub(u.y))).mul(run).mul(0.7);
  // Thin bands, seen from the front and from the side
  const flat = new THREE.RingGeometry(1 - BAND, 1 + BAND, 96, 2), side = new THREE.CylinderGeometry(1, 1, 2.6, 96, 1, true).rotateX(Math.PI / 2);
  // A ring's own uv lies flat across it; this one runs round
  const p = flat.attributes.position!, map = flat.attributes.uv!;
  for (let i = 0; i < p.count; i++) map.setXY(i, Math.atan2(p.getY(i), p.getX(i)) / (Math.PI * 2) + 0.5, (Math.hypot(p.getX(i), p.getY(i)) - 1) / (2 * BAND) + 0.5);
  const mesh = new THREE.Mesh(mergeGeometries([flat, side]), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return mesh;
}

/** Half the width of the ring's band, as a share of its radius. */
const BAND = 0.03;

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
  const fall = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 6, 1, 1), curtain(time));
  fall.position.set(0, 2.7, -CAVE.z * 0.74);

  const pool = new THREE.MeshStandardNodeMaterial({ transparent: true, roughness: 0.3, metalness: 0 });
  const from = length(uv().sub(0.5)).mul(2);
  const wave = mx_noise_float(vec3(positionWorld.xz.mul(1.8), time.mul(0.8)));
  pool.colorNode = mix(vec3(0.02, 0.16, 0.16), vec3(0.5, 0.75, 0.72), smoothstep(0.35, 0.7, wave.add(smoothstep(0.75, 0.2, from).mul(0.2))));
  pool.emissiveNode = vec3(0.01, 0.1, 0.09);
  pool.opacityNode = smoothstep(1, 0.8, from).mul(0.92);
  const basin = new THREE.Mesh(new THREE.CircleGeometry(1, 40), pool);
  basin.receiveShadow = true; // no sun glints this deep in the rock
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
export function updraftColumns(): { object: THREE.Object3D; show(thermals: readonly Thermal[], jets?: readonly Jet[]): void; update(time: number): void } {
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
  const pieces = [0.75, 0.42].map((k) => new THREE.CylinderGeometry(k * 1.1, k * 0.85, 1, 40, 1, true));
  const object = new THREE.InstancedMesh(mergeGeometries(pieces), material, 4);
  object.frustumCulled = false;
  object.renderOrder = 4;
  const helper = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0), way = new THREE.Vector3();
  const show = (thermals: readonly Thermal[], jets: readonly Jet[] = []) => {
    const columns = [
      ...thermals.map(({ x, z, radius, low, high }) => ({ from: [x, low, z], to: [x, high, z], radius })),
      ...jets.map(({ from, to, radius }) => ({ from, to, radius: radius * 0.4 })),
    ].slice(0, 4);
    object.visible = columns.length > 0;
    object.count = columns.length;
    columns.forEach(({ from, to, radius }, i) => {
      way.set(to[0]! - from[0]!, to[1]! - from[1]!, to[2]! - from[2]!);
      helper.position.set((from[0]! + to[0]!) / 2, (from[1]! + to[1]!) / 2, (from[2]! + to[2]!) / 2);
      helper.scale.set(radius, way.length(), radius);
      helper.quaternion.setFromUnitVectors(up, way.normalize());
      helper.updateMatrix();
      object.setMatrixAt(i, helper.matrix);
    });
    object.instanceMatrix.needsUpdate = true;
  };
  return { object, show, update: (t) => void (time.value = t) };
}

/** A ray of sunlight seen in damp air: narrow at the top, 1 m long along +z until it is stretched. Drifting mist breaks it up. */
export function sunShaft(): THREE.Mesh {
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
  const u = uv(), mist = mx_noise_float(positionWorld.mul(1.7).add(vec3(0, AIR.time.mul(-0.22), AIR.time.mul(0.12)))).mul(0.5).add(0.6);
  const face = abs(normalWorldGeometry.dot(normalize(positionWorld.sub(cameraPosition))));
  material.colorNode = vec3(1, 0.74, 0.36);
  material.opacityNode = smoothstep(0, 0.75, face).mul(mist).mul(smoothstep(0, 0.12, u.y)).mul(smoothstep(0, 0.1, float(1).sub(u.y))).mul(0.2);
  const pieces = [1, 0.62, 0.3].map((k) => new THREE.CylinderGeometry(0.24 * k, 0.85 * k, 1, 28, 1, true).rotateX(-Math.PI / 2).translate(0, 0, 0.5));
  const mesh = new THREE.Mesh(mergeGeometries(pieces), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return mesh;
}

/** The streak that a swung torch leaves in the air: brightest behind the flame, thinning out towards where it came from. */
export function swingTrail(): THREE.Mesh {
  const strength = uniform(0), sweep = 1.5, inner = 1.35, outer = 2.5;
  const ring = new THREE.RingGeometry(inner, outer, 30, 4, 0, sweep);
  const p = ring.attributes.position!, map = ring.attributes.uv!;
  for (let i = 0; i < p.count; i++) map.setXY(i, Math.atan2(p.getY(i), p.getX(i)) / sweep, (Math.hypot(p.getX(i), p.getY(i)) - inner) / (outer - inner));
  // It dips on the way, so it is never seen as a flat disc
  ring.rotateX(-Math.PI / 2);
  for (let i = 0; i < p.count; i++) p.setY(i, Math.sin(map.getX(i) * Math.PI) * -0.3 + (map.getY(i) - 0.5) * 0.35);
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const u = uv(), lick = mx_noise_float(vec3(u.x.mul(5), u.y.mul(6), AIR.time.mul(4))).mul(0.5).add(0.5);
  material.colorNode = mix(vec3(1.4, 0.3, 0.04), vec3(2.2, 1.3, 0.5), u.y.mul(u.x.oneMinus()));
  material.opacityNode = pow(u.x.oneMinus(), 1.6).mul(smoothstep(0, 0.5, u.y)).mul(smoothstep(0, 0.35, float(1).sub(u.y))).mul(lick).mul(strength);
  const mesh = new THREE.Mesh(ring, material);
  mesh.userData.strength = strength;
  return mesh;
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
