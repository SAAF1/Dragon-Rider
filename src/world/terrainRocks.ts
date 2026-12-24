import * as THREE from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { float, normalLocal, positionLocal } from 'three/tsl';
import { SHADOW_ONLY_LAYER } from '../rendering/atmosphere';
import { pickLod, type Placement } from './assets';

/** Distances where each lower level starts, as multiples of the formation's own radius. */
const SWITCH_AT = [1.0, 2.7, 8];
/** The part of the world inside the sun's shadow map: a ball ahead of the camera. Matches SHADOW_RANGE in atmosphere.ts. */
const SHADOW_AHEAD = 770;
const SHADOW_BALL = 1250;
const LEVELS = [0, 1, 2, 3] as const;
/** Casters are two levels simpler than the closest rock, and as simple as possible further out. */
const CASTER_LEVELS = [2, 3] as const;

export interface RockInstance {
  matrix: THREE.Matrix4;
  /** What the baked normal map needs: cosine and sine of the turn, and width divided by height. */
  turn: [number, number, number];
  centre: THREE.Vector3;
  radius: number;
  /** Set each frame. */
  distance: number;
  visible: boolean;
}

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
  private readonly casters: THREE.InstancedMesh[] = [];
  private assigned = '';

  constructor(gltf: GLTF, name: string, placements: Placement[], material: THREE.MeshStandardNodeMaterial, /** The same rock, as closeRock.ts draws it. */ readonly closeMaterial: THREE.MeshStandardNodeMaterial) {
    super();
    gltf.scene.updateMatrixWorld(true);
    // Simplified casters sit slightly inside the rock, or they would shade the finer surface.
    const shadow = new THREE.MeshBasicNodeMaterial();
    shadow.positionNode = positionLocal.sub(normalLocal.mul(float(2.2)));

    for (const level of LEVELS) {
      const source = gltf.scene.getObjectByName(`${name}_LOD${level}`) as THREE.Mesh | undefined;
      if (!source) throw new Error(`${name}_LOD${level} is missing`);
      const geometry = decoded(source);
      const mesh = new THREE.InstancedMesh(geometry, material, placements.length);
      geometry.setAttribute('turn', new THREE.InstancedBufferAttribute(new Float32Array(placements.length * 3), 3));
      mesh.receiveShadow = true;
      this.drawn.push(mesh);
      if ((CASTER_LEVELS as readonly number[]).includes(level)) {
        const caster = new THREE.InstancedMesh(geometry, shadow, placements.length);
        caster.castShadow = true;
        caster.layers.set(SHADOW_ONLY_LAYER);
        this.casters.push(caster);
      }
    }
    for (const mesh of [...this.drawn, ...this.casters]) {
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
        centre: bounds.center.clone().applyMatrix4(helper.matrix), radius: bounds.radius * Math.max(s.x, s.y), distance: 0, visible: true,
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
    const shaded = this.instances.map((r) => r.centre.distanceTo(ahead) - r.radius < SHADOW_BALL);
    const key = this.instances.map((r, i) => `${levels[i]}${+r.visible}${+shaded[i]!}`).join();
    if (key === this.assigned) return;
    this.assigned = key;
    this.drawn.forEach((mesh, level) => fill(mesh, this.instances.filter((r, i) => r.visible && levels[i] === level), true));
    this.casters.forEach((mesh, k) => fill(mesh, this.instances.filter((_, i) => shaded[i] && (levels[i]! < 2 ? 0 : 1) === k), false));
  }
}

function fill(mesh: THREE.InstancedMesh, chosen: RockInstance[], turned: boolean): void {
  mesh.count = chosen.length;
  mesh.visible = chosen.length > 0;
  chosen.forEach((r, i) => mesh.setMatrixAt(i, r.matrix));
  mesh.instanceMatrix.needsUpdate = true;
  if (!turned) return;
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
