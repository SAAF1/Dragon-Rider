import * as THREE from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { SHADOW_ONLY_LAYER } from '../rendering/atmosphere';
import { pickLod, type Placement } from './assets';
import { facingOf, Gaze, turnedAway, type Facing } from './gaze';
import { OFTEN } from '../rendering/hold';

/** Distances where each lower level starts, as multiples of the formation's own radius. */
const SWITCH_AT = [1.0, 2.7, 8];
/** The part of the world inside the sun's shadow map: a ball ahead of the camera. Matches SHADOW_RANGE in atmosphere.ts. */
const SHADOW_AHEAD = 770;
const SHADOW_BALL = 1250;
const LEVELS = [0, 1, 2, 3] as const;
/** Levels fine enough that it pays to leave out the parts that cannot be seen. */
const FINE = 2;

export interface RockInstance {
  matrix: THREE.Matrix4;
  /** What the baked normal map needs: cosine and sine of the turn, and width divided by height. */
  turn: [number, number, number];
  centre: THREE.Vector3;
  radius: number;
  /** Set each frame. */
  distance: number;
  visible: boolean;
  /** Which mesh throws its shadow: 0 the finer, 1 the simpler, -1 none. */
  shadow: number;
}

/** A run of triangles in a level's index that lie together and face about the same way. */
interface Patch { start: number; count: number; centre: THREE.Vector3; radius: number; facing: Facing }
/** A level that is drawn for one rock alone, without what that camera cannot see. */
interface Sole { mesh: THREE.InstancedMesh; index: THREE.BufferAttribute; level: number }

const frustum = new THREE.Frustum();
const projection = new THREE.Matrix4();
const sphere = new THREE.Sphere();
const ahead = new THREE.Vector3();

/** The small rock that a place lies in the middle of, if any. Its walls hide most of the others. */
export const hollowRound = (p: THREE.Vector3, rocks: readonly RockInstance[]): RockInstance | undefined => rocks.find((r) => r.radius < 32 && r.centre.distanceTo(p) < r.radius * 0.8);

/** Copies of one formation. Each copy is culled on its own, and casts its shadow with a simpler mesh. */
export class RockLods extends THREE.Group {
  readonly instances: RockInstance[];
  private readonly drawn: THREE.InstancedMesh[] = [];
  private readonly patches: Patch[][] = [];
  /** Fine levels, one mesh for each rock that is that near. */
  private readonly soles = new Map<RockInstance, Sole>();
  /** Such meshes that no rock needs just now, by level. */
  private readonly spare: Sole[][] = Array.from({ length: FINE }, () => []);
  private readonly gaze = new Gaze();
  private assigned = '';

  constructor(gltf: GLTF, name: string, placements: Placement[], material: THREE.MeshStandardNodeMaterial, /** The same rock, as closeRock.ts draws it. */ readonly closeMaterial: THREE.MeshStandardNodeMaterial) {
    super();
    gltf.scene.updateMatrixWorld(true);
    for (const level of LEVELS) {
      const source = gltf.scene.getObjectByName(`${name}_LOD${level}`) as THREE.Mesh | undefined;
      if (!source) throw new Error(`${name}_LOD${level} is missing`);
      const geometry = decoded(source);
      const mesh = new THREE.InstancedMesh(geometry, material, placements.length);
      geometry.setAttribute('turn', new THREE.InstancedBufferAttribute(new Float32Array(placements.length * 3), 3));
      mesh.receiveShadow = true;
      this.drawn.push(mesh);
      if (level < FINE) this.patches.push(patchesOf(geometry));
    }
    for (const mesh of this.drawn) {
      mesh.frustumCulled = false; // Culled per copy below.
      mesh.count = 0;
      mesh.visible = false;
      this.add(mesh);
    }

    const bounds = this.drawn[0]!.geometry.boundingSphere!;
    const helper = new THREE.Object3D();
    this.instances = placements.map(({ position, turn = 0, scale = 1 }) => {
      helper.position.set(...position);
      helper.rotation.set(0, turn, 0);
      if (typeof scale === 'number') helper.scale.setScalar(scale);
      else helper.scale.set(...scale);
      helper.updateMatrix();
      const s = helper.scale;
      return {
        matrix: helper.matrix.clone(), turn: [Math.cos(turn), Math.sin(turn), s.x / s.y],
        centre: bounds.center.clone().applyMatrix4(helper.matrix), radius: bounds.radius * Math.max(s.x, s.y), distance: 0, visible: true, shadow: -1,
      };
    });
  }

  /** Every copy at medium detail, wherever the camera is. For ray casting only; not part of the scene. */
  solid(): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.drawn[1]!.geometry, new THREE.MeshBasicMaterial(), this.instances.length);
    this.instances.forEach((r, i) => mesh.setMatrixAt(i, r.matrix));
    return mesh;
  }

  /** hollow: a small rock that the camera stands inside of. Its walls hide most of the others, so those can be simpler. */
  update(camera: THREE.Camera, hollow?: RockInstance): void {
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const levels = this.instances.map((r) => {
      r.distance = r.centre.distanceTo(camera.position);
      r.visible = frustum.intersectsSphere(sphere.set(r.centre, r.radius));
      return Math.max(pickLod(r.distance / r.radius, SWITCH_AT), hollow && r !== hollow ? 1 : 0);
    });
    camera.getWorldDirection(ahead).multiplyScalar(SHADOW_AHEAD).add(camera.position);
    this.instances.forEach((r, i) => (r.shadow = r.centre.distanceTo(ahead) - r.radius < SHADOW_BALL ? (levels[i]! < 2 ? 0 : 1) : -1));
    const key = this.instances.map((r, i) => `${levels[i]}${+r.visible}`).join(), moved = this.gaze.moved(camera);
    if (key !== this.assigned) this.drawn.forEach((mesh, level) => level >= FINE && fill(mesh, this.instances.filter((r, i) => r.visible && levels[i] === level)));
    if (key !== this.assigned || moved) this.instances.forEach((r, i) => this.look(r, r.visible && levels[i]! < FINE ? levels[i]! : -1));
    this.assigned = key;
  }

  /** Draw a near rock at a fine level, or not at all (-1), without the patches that lie outside the picture or face away. */
  private look(rock: RockInstance, level: number): void {
    let sole = this.soles.get(rock);
    if (sole && sole.level !== level) {
      sole.mesh.visible = false;
      this.spare[sole.level]!.push(sole);
      this.soles.delete(rock);
      sole = undefined;
    }
    if (level < 0) return;
    const from = this.drawn[level]!.geometry.getIndex()!;
    if (!sole) {
      this.soles.set(rock, sole = this.spare[level]!.pop() ?? this.alone(level));
      fill(sole.mesh, [rock]);
    }
    // Facing is worked out in the rock's own space, where stretching has not bent the normals yet
    const scale = rock.matrix.getMaxScaleOnAxis(), eye = local.copy(this.gaze.eye).applyMatrix4(inverse.copy(rock.matrix).invert());
    let used = 0;
    for (const { start, count, centre, radius, facing } of this.patches[level]!) {
      if (turnedAway(facing, centre, radius + 4 / scale, eye) || !this.gaze.sees(place.copy(centre).applyMatrix4(rock.matrix), radius * scale)) continue;
      for (let k = 0; k < count; k++) sole.index.setX(used + k, from.getX(start + k));
      used += count;
    }
    sole.index.clearUpdateRanges();
    sole.index.addUpdateRange(0, Math.max(used, 3));
    sole.index.needsUpdate = true;
    sole.mesh.geometry.setDrawRange(0, used);
    sole.mesh.visible = used > 0;
  }

  /** A mesh for one rock at a level, with a list of triangles of its own on the corners that all share. It is used again and again: see spare. */
  private alone(level: number): Sole {
    const whole = this.drawn[level]!, index = new THREE.BufferAttribute(new Uint32Array(whole.geometry.getIndex()!.count), 1).setUsage(OFTEN) as THREE.BufferAttribute;
    const geometry = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(whole.geometry.attributes)) if (name !== 'turn') geometry.setAttribute(name, a as THREE.BufferAttribute);
    geometry.setAttribute('turn', new THREE.InstancedBufferAttribute(new Float32Array(this.instances.length * 3), 3));
    geometry.setIndex(index);
    // As many places as the others have, so that it shares their shader
    const mesh = new THREE.InstancedMesh(geometry, whole.material, this.instances.length);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.add(mesh);
    return { mesh, index, level };
  }

  /** World-space corners and triangles of a level of one rock, drawn in a little. For RockShadows. */
  inside(rock: RockInstance, level: number, by: number): { points: Float32Array; index: THREE.BufferAttribute } {
    const { geometry } = this.drawn[level]!, position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal');
    const turned = new THREE.Matrix3().getNormalMatrix(rock.matrix), points = new Float32Array(position.count * 3), n = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      n.fromBufferAttribute(normal, i).applyMatrix3(turned).normalize();
      place.fromBufferAttribute(position, i).applyMatrix4(rock.matrix).addScaledVector(n, -by).toArray(points, i * 3);
    }
    return { points, index: geometry.getIndex()! };
  }
}

const local = new THREE.Vector3(), place = new THREE.Vector3(), inverse = new THREE.Matrix4();

/** Put the triangles of a level in order, so that those that lie together and face the same way follow each other. */
function patchesOf(geometry: THREE.BufferGeometry): Patch[] {
  const index = geometry.getIndex()!, position = geometry.getAttribute('position'), cell = geometry.boundingSphere!.radius / 7;
  const at = (i: number, out: THREE.Vector3) => out.fromBufferAttribute(position, index.getX(i));
  const bins = new Map<string, number[]>(), [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let t = 0; t < index.count; t += 3) {
    at(t, a);
    at(t + 1, b);
    at(t + 2, c);
    const middle = a.clone().add(b).add(c).divideScalar(3 * cell), n = b.sub(a).cross(c.sub(a));
    const way = Math.abs(n.y) > Math.max(Math.abs(n.x), Math.abs(n.z)) ? (n.y > 0 ? 'u' : 'd') : Math.floor((Math.atan2(n.x, n.z) / Math.PI + 1) * 3.999);
    const key = `${way},${Math.floor(middle.x)},${Math.floor(middle.y)},${Math.floor(middle.z)}`, bin = bins.get(key);
    if (bin) bin.push(t);
    else bins.set(key, [t]);
  }
  const order = new Uint32Array(index.count), box = new THREE.Box3();
  let used = 0;
  const patches = [...bins.values()].map((triangles): Patch => {
    const start = used;
    box.makeEmpty();
    for (const t of triangles) for (let k = 0; k < 3; k++) {
      order[used++] = index.getX(t + k);
      box.expandByPoint(at(t + k, a));
    }
    return { start, count: used - start, centre: box.getCenter(new THREE.Vector3()), radius: box.getSize(a).length() / 2, facing: facingOf(triangles, at) };
  });
  geometry.setIndex(new THREE.BufferAttribute(order, 1));
  return patches;
}

/** Simplified rock sits slightly inside the drawn one, or it would shade the finer surface. */
const INSIDE = 2.2;

/** The shadows of every rock in the world, in one draw call: simple for those near by, and as simple as possible further out. */
export class RockShadows extends THREE.Mesh {
  private readonly runs: { rock: RockInstance; levels: Uint32Array[] }[] = [];
  private assigned = '';

  constructor(rocks: readonly RockLods[]) {
    const geometry = new THREE.BufferGeometry(), chunks: Float32Array[] = [], runs: { rock: RockInstance; levels: Uint32Array[] }[] = [];
    let corners = 0, most = 0;
    for (const lods of rocks) {
      for (const rock of lods.instances) {
        const levels = [2, 3].map((level) => {
          const { points, index } = lods.inside(rock, level, INSIDE), first = corners;
          chunks.push(points);
          corners += points.length / 3;
          return Uint32Array.from(index.array, (i) => i + first);
        });
        most += levels[0]!.length;
        runs.push({ rock, levels });
      }
    }
    const position = new Float32Array(corners * 3);
    let at = 0;
    for (const chunk of chunks) {
      position.set(chunk, at);
      at += chunk.length;
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(most), 1).setUsage(OFTEN) as THREE.BufferAttribute);
    super(geometry, new THREE.MeshBasicNodeMaterial());
    this.name = 'rock_shadows';
    this.runs = runs;
    this.castShadow = true;
    this.frustumCulled = false;
    this.layers.set(SHADOW_ONLY_LAYER);
  }

  /** Call after the rocks have been updated. */
  update(): void {
    const key = this.runs.map(({ rock }) => rock.shadow).join();
    if (key === this.assigned) return;
    this.assigned = key;
    const index = this.geometry.getIndex()!;
    let used = 0;
    for (const { rock, levels } of this.runs) {
      if (rock.shadow < 0) continue;
      (index.array as Uint32Array).set(levels[rock.shadow]!, used);
      used += levels[rock.shadow]!.length;
    }
    index.clearUpdateRanges();
    index.addUpdateRange(0, Math.max(used, 3));
    index.needsUpdate = true;
    this.geometry.setDrawRange(0, used);
    this.visible = used > 0;
  }
}

function fill(mesh: THREE.InstancedMesh, chosen: RockInstance[]): void {
  mesh.count = chosen.length;
  mesh.visible = chosen.length > 0;
  chosen.forEach((r, i) => mesh.setMatrixAt(i, r.matrix));
  mesh.instanceMatrix.needsUpdate = true;
  const turn = mesh.geometry.attributes.turn as THREE.InstancedBufferAttribute;
  chosen.forEach((r, i) => turn.setXYZ(i, ...r.turn));
  turn.needsUpdate = true;
}

/** Undo Meshopt's packed positions, so every level shares one plain metre-based space. */
function decoded(source: THREE.Mesh): THREE.BufferGeometry {
  const geometry = source.geometry.clone();
  const packed = geometry.attributes.position as THREE.BufferAttribute;
  const plain = new Float32Array(packed.count * 3);
  const p = new THREE.Vector3();
  for (let i = 0; i < packed.count; i++) p.fromBufferAttribute(packed, i).applyMatrix4(source.matrixWorld).toArray(plain, i * 3);
  geometry.setAttribute('position', new THREE.BufferAttribute(plain, 3));
  // The box and sphere that came with the file are in packed units, and rays are tested against them first
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
