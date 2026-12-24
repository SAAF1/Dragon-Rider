import { FILM } from './thrift';
import * as THREE from 'three/webgpu';
import { shared } from '../light/shared';
import {
  attribute, cameraPosition, cameraViewMatrix, clamp, color, dot, exp, float, fract, instancedBufferAttribute, length, luminance, max, mix, mx_noise_float, normalMap, normalWorldGeometry, normalize,
  positionLocal, positionWorld, sin, smoothstep, step, texture, uv, vec3, type vec4,
} from 'three/tsl';
import { pour, washed, wetted } from '../light/wetness';
import { AIR } from '../light/worldField';
import { SWELL } from '../rendering/sea';
import { HERO_LAYER, SHADOW_ONLY_LAYER } from '../rendering/atmosphere';
import { LIGHT } from '../light/surroundings';
import { loadAsset, pickLod } from './assets';
import { LAMPS } from './lamps';
import { RockLods } from './terrainRocks';

/** The building kits: timber and stone for what is seen from the air, near, court and props for what people stand next to. Each is one file with one set of textures, shared by every piece in it. */
type KitName = 'arch_timber' | 'arch_stone' | 'arch_near' | 'arch_house' | 'arch_court' | 'arch_props';

/** All sheets but the one of the props keep their glowing strip (windows, lanterns, coals) at the very bottom of the picture (texture v). */
const GLOW_BELOW = 0.984;

/** Where the brass lies on the court's sheet, in the same measure. */
const BRASS = [0.664, 0.713] as const;

/** Shared by every moving part of the kits. */
export const windTime = shared(0);
/** Firelight that the lit Wind-Beacon throws on nearby stone. Strength 0 is dormant. */
export const beaconFire = { at: shared(new THREE.Vector3()), strength: shared(0) };

export interface Kit {
  name: KitName;
  material: THREE.MeshStandardNodeMaterial;
  cloth: THREE.MeshStandardNodeMaterial;
  piece(name: string, lod: number): Piece;
  has(name: string): boolean;
  /** Join pieces into a new one that can be placed as a whole. */
  compose(name: string, items: Placed[]): void;
}

/** One model at one level of detail, and how it stands in its file. */
export interface Piece { geometry: THREE.BufferGeometry; matrixWorld: THREE.Matrix4 }

const kits = new Map<KitName, Promise<Kit>>();

export function loadKit(name: KitName): Promise<Kit> {
  let kit = kits.get(name);
  if (!kit) kits.set(name, kit = makeKit(name));
  return kit;
}

async function makeKit(name: KitName): Promise<Kit> {
  const gltf = await loadAsset(name);
  gltf.scene.updateMatrixWorld(true);
  const pieces = new Map<string, THREE.Mesh>();
  gltf.scene.traverse((node) => node instanceof THREE.Mesh && pieces.set(node.name, node));
  const source = pieces.values().next().value!.material as THREE.MeshStandardMaterial;
  for (const map of [source.map!, source.normalMap!, source.roughnessMap!]) map.anisotropy = 8;
  const made = new Map<string, Piece>();
  const kit: Kit = {
    name,
    material: kitMaterial(name, source, false),
    cloth: kitMaterial(name, source, true),
    piece(piece, lod) {
      const mesh = pieces.get(`${piece}_LOD${lod}`) ?? made.get(`${piece}_LOD${lod}`);
      if (!mesh) throw new Error(`${piece}_LOD${lod} is missing from ${name}`);
      return mesh;
    },
    has: (piece) => pieces.has(`${piece}_LOD0`) || made.has(`${piece}_LOD0`),
    compose(piece, items) {
      for (let lod = 0; lod < 3; lod++) made.set(`${piece}_LOD${lod}`, { geometry: mergePieces(kit, items, lod, new THREE.Vector3()), matrixWorld: new THREE.Matrix4() });
    },
  };
  return kit;
}

/** Mirrors review_material in pipeline/blender/arch/mesh.py: vertex colour is AO, moss, tint. */
function kitMaterial(name: KitName, source: THREE.MeshStandardMaterial, cloth: boolean): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshPhysicalNodeMaterial({
    map: source.map, normalMap: source.normalMap, side: cloth ? THREE.DoubleSide : THREE.FrontSide,
  });
  const masks = attribute<'vec4'>('color', 'vec4');
  const base = texture(source.map!).rgb;
  const orm = texture(source.roughnessMap!);
  const wooden = name !== 'arch_stone' && name !== 'arch_court', close = name === 'arch_near' || name === 'arch_house' || name === 'arch_court' || name === 'arch_props';
  /** Sheets whose metal channel holds height. */
  const relief = name === 'arch_near' || name === 'arch_court' || name === 'arch_house';
  const scale = wooden || close ? 0.9 : 0.24;
  const patch = mx_noise_float(positionWorld.mul(scale)).mul(0.35)
    .add(mx_noise_float(positionWorld.mul(scale * 0.21)).mul(0.35)).add(0.5);
  // Rain streaks: noise that is stretched downwards.
  const thin = wooden ? 1.3 : 0.35;
  const rain = mx_noise_float(positionWorld.mul(vec3(thin, thin * 0.07, thin))).mul(0.5).add(0.5);
  const shade = masks.r.mul(orm.r);
  // Every stone and board has its own tint value; a second use of that number gives it its own hue as well.
  const swing = sin(masks.b.mul(61)).mul(name === 'arch_stone' ? 0.075 : 0.06);
  const varied = base.mul(vec3(swing.add(1), swing.mul(0.1).add(1), swing.mul(-1.3).add(1)));
  // Sun and salt bleach what is exposed, in the same downward streaks. AO keeps it out of the corners.
  const bleached = clamp(rain.mul(3.2).sub(1.15), 0, 1).mul(masks.r).mul(name === 'arch_timber' ? 0.4 : name === 'arch_props' ? 0.15 : 0.3);
  const aged = mix(varied, vec3(1.36, 1.3, 1.18).mul(luminance(varied)), bleached);
  const lift = name === 'arch_timber' ? vec3(0.96, 0.81, 0.66) : name === 'arch_near' ? vec3(1.02, 0.9, 0.76) : name === 'arch_house' ? vec3(1, 0.9, 0.78) : vec3(1);
  const weathered = name === 'arch_timber' ? mix(aged, vec3(luminance(aged)), 0.3) : aged;
  const worn = weathered.mul(lift).mul(shade).mul(masks.b.mul(1.9).add(0.25)).mul(patch.mul(0.8).add(0.7)).mul(rain.mul(0.64).add(0.78));
  const grow = masks.g.mul(normalWorldGeometry.y.mul(0.45).add(0.55)).add(patch.mul(1.6).sub(0.8));
  // Up close it is seen to grow out of the joints and cracks, where feet do not reach. There the metal channel holds height
  const low = smoothstep(0.34, 0.06, orm.b);
  const mossy = relief ? smoothstep(0.35, 0.95, masks.g.mul(patch.mul(1.7).sub(0.5)).mul(low.mul(1.5).add(0.08)).mul(2.3)).mul(step(0.02, masks.g)).mul(normalWorldGeometry.y.mul(0.5).add(0.5)).mul(0.9)
    : smoothstep(0.38, 0.72, grow).mul(step(0.02, masks.g)).mul(name === 'arch_timber' ? 0.68 : 0.85);
  const moss = color(close ? 0x4c4f2c : name === 'arch_timber' ? 0x595732 : 0x5d6130).mul(luminance(base).mul(4).add(0.35)).mul(masks.r);
  // The hoops and handles of the scanned things are old iron, painted as such
  const albedo = mix(worn, moss, mossy).mul(name === 'arch_props' ? mix(float(1), float(0.4), orm.b) : float(1));
  // Eaves and floors above keep the rain off: what sees little sky stays dry
  const open = masks.r.mul(normalWorldGeometry.y.mul(0.5).add(0.75));
  const rained = max(AIR.soaked(normalWorldGeometry.y as THREE.Node<'float'>, open as THREE.Node<'float'>), washed(SWELL, patch as THREE.Node<'float'>).mul(0.85));
  // Decks where fish is landed never quite dry: water stands in the joints and in worn hollows
  const spilt = mx_noise_float(positionWorld.mul(0.31).add(7.3)).add(mx_noise_float(positionWorld.mul(1.7)).mul(0.3));
  const wet = close ? clamp(max(rained, smoothstep(0.08, 0.42, spilt.add(low.mul(relief ? 0.12 : 0))).mul(smoothstep(0.8, 0.97, normalWorldGeometry.y)).mul(name === 'arch_house' ? 0 : name === 'arch_court' ? 0.4 : 0.62)), 0, 1) : rained;
  const grained = normalMap(texture(source.normalMap!)).transformDirection(cameraViewMatrix);
  const film = wetted({
    colour: albedo as unknown as THREE.Node<'vec3'>, rough: mix(orm.g, float(0.95), mossy) as THREE.Node<'float'>, normal: grained as unknown as THREE.Node<'vec3'>, smooth: normalWorldGeometry,
    porous: wooden ? 0.85 : 0.75,
  }, wet as THREE.Node<'float'>);
  // Cloth soaks through: it darkens, but no film stands on it
  pour(material, cloth ? { ...film, coat: film.coat.mul(0.12) as THREE.Node<'float'> } : film);
  // Brass on the court's sheet lies between these two heights; see court_sheet.py
  const brass = name === 'arch_court' ? step(BRASS[0], uv().y).mul(step(uv().y, BRASS[1])) : undefined;
  material.metalnessNode = brass ? brass.mul(0.85) : close ? float(0) : orm.b;

  const glow = base.mul(step(0.5, masks.a)).mul(3.5);
  if (name === 'arch_stone') {
    const toFire = beaconFire.at.sub(positionWorld);
    const facing = clamp(dot(normalWorldGeometry, normalize(toFire)).mul(0.6).add(0.4), 0, 1);
    const reach = exp(length(toFire).mul(-0.022));
    material.emissiveNode = glow.add(albedo.mul(color(0xffb765)).mul(facing.mul(reach).mul(beaconFire.strength)));
  } else {
    // Lanterns too far off to be real lights still show their pools on the boards
    const lamp = attribute<'vec4'>('lamp', 'vec4');
    material.emissiveNode = close || cloth ? glow : glow.add(albedo.mul(LAMPS.painted(lamp, positionWorld, normalWorldGeometry)).div(Math.PI));
  }
  if (cloth) {
    // slack is how far this point is from the pole, in metres.
    const slack = attribute<'float'>('slack', 'float');
    const wave = sin(slack.mul(1.3).sub(windTime.mul(4.2)).add(positionLocal.x.mul(0.05)))
      .add(sin(slack.mul(2.7).sub(windTime.mul(6.7)).add(positionLocal.z.mul(0.11))).mul(0.4));
    // Slack in a lull, streaming and cracking in a gust or when wings beat past
    const hard = length(AIR.blow(positionLocal)).mul(0.11).add(0.25).toVar();
    material.positionNode = positionLocal.add(vec3(wave.mul(slack).mul(0.045), wave.mul(slack).mul(0.02).sub(slack.mul(smoothstep(0.9, 0.3, hard)).mul(0.22)), wave.mul(slack).mul(0.06)).mul(hard));
  }
  return material;
}

export interface Placed {
  piece: string;
  matrix: THREE.Matrix4;
}

const UP = new THREE.Vector3(0, 1, 0);

/** turn 0 faces +Z. scale may be negative in x to mirror a piece. */
export function placed(piece: string, at: THREE.Vector3, turn = 0, scale: number | [number, number, number] = 1): Placed {
  const size = typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : new THREE.Vector3(...scale);
  return { piece, matrix: new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromAxisAngle(UP, turn), size) };
}

/** Join placed pieces into one geometry in world space, relative to origin. slack: how loose cloth is, by its distance from the pole, or below the line that it hangs on. */
export function mergePieces(kit: Kit, items: Placed[], lod: number, origin: THREE.Vector3, slack: 'pole' | 'line' | false = false): THREE.BufferGeometry {
  const parts = items.map(({ piece, matrix }) => {
    const mesh = kit.piece(piece, lod);
    return { geometry: mesh.geometry, matrix: matrix.clone().multiply(mesh.matrixWorld), start: new THREE.Vector3().setFromMatrixPosition(matrix) };
  });
  const vertices = parts.reduce((n, p) => n + p.geometry.attributes.position!.count, 0);
  const indices = parts.reduce((n, p) => n + p.geometry.index!.count, 0);
  const position = new Float32Array(vertices * 3), normal = new Int8Array(vertices * 4), map = new Float32Array(vertices * 2);
  const masks = new Uint8Array(vertices * 4), index = new Uint32Array(indices), loose = new Float32Array(slack ? vertices : 0);
  const p = new THREE.Vector3(), n = new THREE.Vector3(), turn = new THREE.Matrix3();
  let v = 0, i = 0;
  for (const { geometry, matrix, start } of parts) {
    const { position: gp, normal: gn, uv: gu, color: gc } = geometry.attributes as Record<string, THREE.BufferAttribute>;
    const mirrored = matrix.determinant() < 0;
    turn.getNormalMatrix(matrix);
    for (let k = 0; k < gp!.count; k++) {
      p.fromBufferAttribute(gp!, k).applyMatrix4(matrix);
      n.fromBufferAttribute(gn!, k).applyMatrix3(turn).normalize();
      const at = v + k;
      if (slack) loose[at] = slack === 'pole' ? p.distanceTo(start) : Math.max(start.y - 0.12 - p.y, 0);
      p.sub(origin).toArray(position, at * 3);
      normal.set([n.x * 127, n.y * 127, n.z * 127, 0], at * 4);
      map[at * 2] = gu!.getX(k);
      map[at * 2 + 1] = gu!.getY(k);
      // Marked per vertex, not worked out per pixel: on thin slivers the interpolated texture position overshoots.
      const glowing = kit.name !== 'arch_props' && gu!.getY(k) > GLOW_BELOW ? 255 : 0;
      masks.set([gc!.getX(k) * 255, gc!.getY(k) * 255, gc!.getZ(k) * 255, glowing], at * 4);
    }
    const gi = geometry.index!;
    for (let k = 0; k < gi.count; k += 3) {
      index[i++] = v + gi.getX(k);
      index[i++] = v + gi.getX(k + (mirrored ? 2 : 1));
      index[i++] = v + gi.getX(k + (mirrored ? 1 : 2));
    }
    v += gp!.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(position, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normal, 4, true));
  out.setAttribute('uv', new THREE.BufferAttribute(map, 2));
  out.setAttribute('color', new THREE.BufferAttribute(masks, 4, true));
  if (slack) out.setAttribute('slack', new THREE.BufferAttribute(loose, 1));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  out.computeBoundingSphere();
  return out;
}

/** The camera draws detailed meshes, the shadow map draws one simple one. */
function shadowOnly<T extends THREE.Object3D>(object: T): T {
  object.layers.set(SHADOW_ONLY_LAYER);
  object.castShadow = true;
  return object;
}

interface Close { kit: Kit; pieces: ReadonlySet<string>; within: number }

export interface BuildingOptions {
  /** Pieces under a few pixels, at this many times their size, are skipped. */
  hideAt?: number;
  /** Better models of the same pieces from other kits, for as near as so many metres. */
  close?: readonly Close[];
  /** Metres after which nothing is drawn. */
  until?: number;
  /** Too small for the landscape's shadow map. */
  slight?: boolean;
  /** Drawn with another material than the kit's own. */
  material?: THREE.Material;
}

/** Pieces thinner than a pixel of the landscape's shadow map, which is about a metre. */
const SLIGHT = new Set(['rail', 'lantern', 'bridge', 'rack', 'props', 'flagpole', 'stair']);

/** Metres round the eye in which things throw sharp shadows. */
const SHARP = 13;
/** Metres from which a group's shadows on the landscape are seen no more. */
const SHADED = 1500;
const CASTER = new THREE.MeshBasicNodeMaterial();

/** These hold most triangles, so they give up their finest level sooner. */
const HOUSES = new Set(['hall', 'longhouse', 'hut', 'shed']);
const THIN = new Set(['rail', 'stair', 'lantern', 'flagpole', 'bridge', 'bridge_post']);

const frustum = new THREE.Frustum(), projection = new THREE.Matrix4(), sphere = new THREE.Sphere();

/** Groups with more pieces than this draw all their simplest models at once. */
const MANY = 40;
interface Far { mesh: THREE.Mesh; all: Uint32Array; runs: [number, number][]; index: THREE.BufferAttribute }

/**
 * All the buildings of a zone, one instanced mesh per model and level of detail. Each piece is culled and picks its
 * level on its own. One simplified mesh casts the shadow of the whole group.
 *
 * Not a BatchedMesh: WebGPU has no multi-draw, so three.js would issue one draw call for every visible piece.
 */
export class Buildings extends THREE.Group {
  private readonly pieces: { model: THREE.InstancedMesh[]; matrix: THREE.Matrix4; centre: THREE.Vector3; radius: number; level: number; haste: number; within: number; lamp: THREE.Vector4 }[] = [];
  private readonly drawn: THREE.InstancedMesh[] = [];
  private readonly sharp = new Map<THREE.InstancedMesh[], THREE.InstancedMesh>();
  private readonly caster?: THREE.Mesh;
  private readonly shaded = new THREE.Vector3(Infinity, 0, 0);
  private filmed = false;

  private readonly far?: Far;
  private readonly hideAt: number;
  private readonly until: number;

  /** switchAt: metres at which the next level starts. */
  constructor(kit: Kit, items: Placed[], private readonly switchAt: readonly number[], { hideAt = 260, close, until = Infinity, slight = false, material }: BuildingOptions = {}) {
    super();
    this.hideAt = hideAt;
    this.until = until;
    const closer = (piece: string) => close?.find((c) => c.pieces.has(piece));
    const MIRROR = new THREE.Matrix4().makeScale(-1, 1, 1);
    const plan = items.map(({ piece, matrix }) => {
      // Mirrored pieces need their own copy with the faces turned round.
      const mirrored = matrix.determinant() < 0;
      return { key: piece + (mirrored ? '-' : ''), piece, mirrored, matrix: mirrored ? matrix.clone().multiply(MIRROR) : matrix };
    });
    const models = new Map<string, THREE.InstancedMesh[]>();
    for (const { key, piece, mirrored, matrix } of plan) {
      let model = models.get(key);
      if (!model) {
        const self = { piece, matrix: mirrored ? MIRROR : new THREE.Matrix4() };
        const copies = plan.filter((p) => p.key === key).length;
        const made = (from: Kit, lod: number) => {
          const geometry = mergePieces(from, [self], lod, new THREE.Vector3());
          geometry.setAttribute('lamp', new THREE.InstancedBufferAttribute(new Float32Array(copies * 4), 4));
          const mesh = new THREE.InstancedMesh(geometry, material ?? from.material, copies);
          mesh.name = `${key}_LOD${lod}`;
          mesh.receiveShadow = true;
          mesh.frustumCulled = false; // Culled per piece below.
          mesh.count = 0;
          mesh.visible = false;
          return mesh;
        };
        // Thin things look the same in the middle distance as far away, and one drawing for both is cheaper
        model = [...switchAt, 0].map((_, lod) => made(kit, lod));
        if (kit.name === 'arch_timber' && THIN.has(piece)) model[1] = model[2]!;
        // Level 0 is the close one, or the finest there is
        const better = closer(piece);
        model.unshift(better ? made(better.kit, 0) : model[0]!);
        models.set(key, model);
        // What stands round the player throws sharp shadows too, from a simpler model. A floor only catches them
        const from = better ? (HOUSES.has(piece) ? undefined : better.kit) : kit.name !== 'arch_timber' && kit.name !== 'arch_stone' ? kit : undefined;
        if (from && piece !== 'deck' && piece !== 'court') {
          const twin = new THREE.InstancedMesh(mergePieces(from, [self], 1, new THREE.Vector3()), material ?? CASTER, copies);
          twin.name = `${key}_shadow`;
          twin.castShadow = true;
          twin.frustumCulled = twin.visible = false;
          twin.layers.set(HERO_LAYER);
          this.sharp.set(model, twin);
          this.add(twin);
        }
        this.drawn.push(...new Set(model));
      }
      const bounds = model[0]!.geometry.boundingSphere!.clone().applyMatrix4(matrix);
      this.pieces.push({ model, matrix, centre: bounds.center, radius: bounds.radius, level: -1, haste: HOUSES.has(piece) ? 1.8 : 1, within: (closer(piece)?.within ?? 0) * (piece === 'deck' ? 1 / 3 : 1), lamp: LAMPS.closest(bounds.center, bounds.radius + 9) });
    }
    if (this.drawn.length) this.add(...this.drawn);
    this.far = !material && this.pieces.length > MANY ? this.merge(kit, items) : undefined;
    if (slight) return;
    const middle = new THREE.Box3().setFromPoints(this.pieces.map((p) => p.centre)).getCenter(new THREE.Vector3());
    // A deck's shadow is that of a board: the close kit has it in fewer triangles
    const plainer: Kit = { ...kit, piece: (piece, lod) => ((piece === 'deck' && closer(piece)?.kit) || kit).piece(piece, lod) };
    const caster = shadowOnly(new THREE.Mesh(mergePieces(plainer, items.filter((i) => !SLIGHT.has(i.piece)), switchAt.length, middle), new THREE.MeshBasicNodeMaterial()));
    caster.position.copy(middle);
    this.add(this.caster = caster);
  }

  /** All pieces at their simplest in one mesh, of which each frame draws a choice: one draw call where there would be one for every model. */
  private merge(kit: Kit, items: readonly Placed[]): Far {
    const middle = new THREE.Box3().setFromPoints(this.pieces.map((p) => p.centre)).getCenter(new THREE.Vector3()), lod = this.switchAt.length;
    const geometry = mergePieces(kit, [...items], lod, middle), all = geometry.index!.array as Uint32Array, runs: [number, number][] = [];
    const lamps = new Float32Array(geometry.attributes.position!.count * 4);
    let first = 0, corner = 0;
    items.forEach(({ piece }, i) => {
      const { index, attributes } = kit.piece(piece, lod).geometry, { lamp } = this.pieces[i]!;
      runs.push([first, first + index!.count]);
      first += index!.count;
      for (let k = 0; k < attributes.position!.count; k++) lamp.toArray(lamps, corner++ * 4);
    });
    geometry.setAttribute('lamp', new THREE.BufferAttribute(lamps, 4));
    const index = new THREE.BufferAttribute(new Uint32Array(all.length), 1).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute;
    geometry.setIndex(index);
    const mesh = new THREE.Mesh(geometry, kit.material);
    mesh.name = 'far';
    mesh.position.copy(middle);
    mesh.receiveShadow = true;
    mesh.frustumCulled = mesh.visible = false; // Chosen piece by piece
    this.add(mesh);
    return { mesh, all, runs, index };
  }

  /** Every piece at its simplest, for collisions. */
  solids(): { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] {
    return this.pieces.map(({ model, matrix }) => ({ geometry: model.at(-1)!.geometry, matrix }));
  }

  /** The ball round every piece, for whoever needs to keep clear of them. */
  bounds(): { centre: THREE.Vector3; radius: number }[] {
    return this.pieces.map(({ centre, radius }) => ({ centre, radius }));
  }

  /** The simple models that cast sharp shadows, for what stands near enough. */
  private cast(eye: THREE.Vector3): void {
    if (!this.sharp.size || (eye.distanceTo(this.shaded) < 1 && this.filmed === FILM.talk)) return;
    this.shaded.copy(eye);
    this.filmed = FILM.talk;
    const reach = this.filmed ? SHARP * 0.25 : SHARP;
    for (const twin of this.sharp.values()) twin.count = 0;
    for (const p of this.pieces) {
      const twin = this.sharp.get(p.model);
      if (twin && p.centre.distanceTo(eye) < p.radius + reach) twin.setMatrixAt(twin.count++, p.matrix);
    }
    for (const twin of this.sharp.values()) {
      twin.visible = twin.count > 0;
      twin.instanceMatrix.needsUpdate = true;
    }
  }

  update(camera: THREE.Camera): void {
    this.cast(camera.position);
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    let changed = false;
    const hideAt = this.hideAt * (FILM.talk ? 0.2 : 1);
    if (this.caster) this.caster.visible = this.caster.position.distanceTo(camera.position) - this.caster.geometry.boundingSphere!.radius < SHADED;
    for (const p of this.pieces) {
      const distance = Math.max(0, p.centre.distanceTo(camera.position) - p.radius);
      const seen = distance <= p.radius * hideAt && distance <= this.until && frustum.intersectsSphere(sphere.set(p.centre, p.radius));
      const level = !seen ? -1 : distance < p.within ? 0 : 1 + pickLod(distance * p.haste, this.switchAt);
      changed ||= level !== p.level;
      p.level = level;
    }
    if (!changed) return;
    for (const mesh of this.drawn) mesh.count = 0;
    let used = 0;
    for (const [i, p] of this.pieces.entries()) {
      if (this.far && p.level >= 0 && p.model[p.level] === p.model.at(-1)) {
        const run = this.far.all.subarray(...this.far.runs[i]!);
        (this.far.index.array as Uint32Array).set(run, used);
        used += run.length;
        continue;
      }
      const mesh = p.model[p.level];
      if (!mesh) continue;
      (mesh.geometry.attributes.lamp as THREE.InstancedBufferAttribute).setXYZW(mesh.count, p.lamp.x, p.lamp.y, p.lamp.z, p.lamp.w);
      mesh.setMatrixAt(mesh.count++, p.matrix);
    }
    for (const mesh of this.drawn) {
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = (mesh.geometry.attributes.lamp as THREE.InstancedBufferAttribute).needsUpdate = true;
    }
    if (this.far) {
      const { mesh, index } = this.far;
      index.clearUpdateRanges();
      index.addUpdateRange(0, Math.max(used, 3));
      index.needsUpdate = true;
      mesh.geometry.setDrawRange(0, used);
      mesh.visible = used > 0;
    }
  }
}

/** All the flags of a zone, or all its washing, in one mesh that the wind moves. Too thin and small to be worth a shadow. */
export function flags(kit: Kit, items: Placed[], lod = 1, slack: 'pole' | 'line' = 'pole'): THREE.Mesh {
  const middle = items.reduce((sum, f) => sum.add(new THREE.Vector3().setFromMatrixPosition(f.matrix)), new THREE.Vector3()).divideScalar(items.length);
  const mesh = new THREE.Mesh(mergePieces(kit, items, lod, middle, slack), kit.cloth);
  mesh.position.copy(middle);
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Finds rock surfaces in the finished scene, so that buildings fit whatever terrain is there. Falls back to a given
 * distance where a ray finds nothing sensible.
 */
export class Surveyor {
  private readonly ray = new THREE.Raycaster();
  private readonly rocks: THREE.InstancedMesh[] = [];

  /** world is the group that holds every world part. */
  constructor(world: THREE.Object3D | null) {
    world?.traverse((o) => {
      if (!(o instanceof RockLods)) return;
      this.rocks.push(o.solid());
    });
  }

  private hit(from: THREE.Vector3, direction: THREE.Vector3, reach: number): THREE.Vector3 | undefined {
    this.ray.set(from, direction);
    this.ray.far = reach;
    return this.ray.intersectObjects(this.rocks, false)[0]?.point;
  }

  /** Distance from a spire's axis to its wall at height y, looking in from azimuth. */
  wall(axis: [number, number], y: number, azimuth: number, expected: number): number {
    const out = new THREE.Vector3(Math.sin(azimuth), 0, Math.cos(azimuth));
    const from = new THREE.Vector3(axis[0], y, axis[1]).addScaledVector(out, expected * 1.6);
    const found = this.hit(from, out.clone().negate(), expected * 1.2);
    return found ? Math.hypot(found.x - axis[0], found.z - axis[1]) : expected;
  }

  /**
   * The best place near a point for something of the given radius: solid under its whole footprint, as level as
   * possible, and clear of what stands there already. Undefined where there is no such place.
   */
  site(x: number, z: number, radius: number, taken: { at: THREE.Vector3; radius: number }[], reach = 200): THREE.Vector3 | undefined {
    let best: { at: THREE.Vector3; cost: number } | undefined;
    for (let i = 0; i < 70; i++) {
      // A sunflower spiral covers the disc evenly, nearest places first.
      const away = reach * Math.sqrt(i / 70), a = i * 2.39996;
      if (best && away * 0.12 > best.cost) break;
      const cx = x + Math.cos(a) * away, cz = z + Math.sin(a) * away;
      if (taken.some((t) => Math.hypot(t.at.x - cx, t.at.z - cz) < t.radius + radius)) continue;
      const heights: number[] = [];
      for (const [ox, oz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const hit = this.hit(new THREE.Vector3(cx + ox * radius, 2600, cz + oz * radius), new THREE.Vector3(0, -1, 0), 1400);
        if (!hit) break;
        heights.push(hit.y);
      }
      if (heights.length < 5) continue;
      const low = Math.min(...heights), cost = (Math.max(...heights) - low) + away * 0.12;
      // Stand a little above the lowest corner: every piece has footings that run down into the rock.
      if (!best || cost < best.cost) best = { at: new THREE.Vector3(cx, low + (heights[0]! - low) * 0.5, cz), cost };
    }
    if (best) taken.push({ at: best.at, radius });
    return best?.at;
  }

  /** Height of the ground at a point, looking down from above. */
  ground(x: number, z: number, expected: number, above = 60, below = 60): number {
    return this.hit(new THREE.Vector3(x, expected + above, z), new THREE.Vector3(0, -1, 0), above + below)?.y ?? expected;
  }
}

/** Soft additive fire on an upright tube. twist gives the braided strands of the beacon's pillar. */
export function fireMaterial(options: { low: number; high: number; blue: number; speed: number; twist: number; turns: number; tall: number }): THREE.MeshBasicNodeMaterial {
  const { low, high, blue, speed, twist, turns, tall } = options;
  const h = uv().y;
  const angle = uv().x.mul(Math.PI * 2);
  const t = windTime.mul(speed);
  // Sampled round a circle, so the pattern meets itself.
  const round = vec3(sin(angle.add(Math.PI / 2)), h.mul(tall).sub(t), sin(angle));
  const billow = mx_noise_float(round.mul(vec3(1.4, 1, 1.4))).add(mx_noise_float(round.mul(vec3(3.1, 2.3, 3.1))).mul(0.5));
  const strand = (k: number, phase: number) =>
    max(0, sin(angle.mul(k).add(h.mul(turns)).add(billow.mul(1.6)).sub(t.mul(0.6)).add(phase))).pow(7);
  const strands = strand(2, 0).add(strand(1, 2.1)).add(max(0, sin(angle.mul(2).sub(h.mul(turns * 0.8)).add(billow.mul(1.9)).add(1.3))).pow(9));
  const view = normalize(cameraPosition.sub(positionWorld));
  const body = clamp(dot(normalWorldGeometry, view).abs(), 0, 1).pow(1.6);
  const tongues = smoothstep(h.mul(1.15).sub(0.45), h.mul(1.15).add(0.35), billow.mul(0.5).add(0.62));
  const ends = smoothstep(0, 0.05, h).mul(smoothstep(1, 0.35, h));
  const shape = mix(tongues.mul(body), strands.mul(0.9).add(0.16).mul(body), twist).mul(ends);
  const hot = mix(color(high), color(low), smoothstep(0.05, 0.75, shape));
  const material = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
  const tint = mix(hot, color(blue), smoothstep(0.35, 0.75, h).mul(1 - twist));
  material.colorNode = tint.mul(shape).mul(2.4);
  return material;
}

/** Slow smoke from chimneys: soft puffs that rise, spread and thin out. One draw call for all of them. */
export function smoke(sources: THREE.Vector3[], puffs = 14): THREE.Sprite {
  const count = sources.length * puffs;
  const place = new Float32Array(count * 4);
  sources.forEach((s, i) => {
    for (let k = 0; k < puffs; k++) place.set([s.x, s.y, s.z, k / puffs + i * 0.37], (i * puffs + k) * 4);
  });
  const at = instancedBufferAttribute(new THREE.InstancedBufferAttribute(place, 4)) as unknown as ReturnType<typeof vec4>;
  const age = fract(at.w.add(windTime.mul(0.045)));
  const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
  const blown = AIR.gust(at.xz as THREE.Node<'vec2'>), wash = AIR.wash(at.xyz as THREE.Node<'vec3'>).mul(age).mul(1.4);
  const drift = vec3(age.mul(-9).mul(blown.mul(1.3).add(0.4)).add(wash.x), age.pow(0.8).mul(blown.mul(-9).add(27)), age.mul(4).mul(blown.mul(1.3).add(0.4)).add(wash.y)).add(vec3(sin(age.mul(9).add(at.w.mul(20))).mul(age).mul(1.6), 0, 0));
  material.positionNode = at.xyz.add(drift);
  material.scaleNode = age.mul(13).add(1.8);
  const d = length(uv().sub(0.5)).mul(2);
  const wisps = mx_noise_float(vec3(uv().mul(3.2), at.w.mul(13).add(windTime.mul(0.12)))).mul(0.55).add(0.6);
  material.colorNode = LIGHT.white(positionWorld, normalize(positionWorld.sub(cameraPosition)) as THREE.Node<'vec3'>).mul(vec3(0.62, 0.6, 0.58));
  material.opacityNode = smoothstep(1, 0.1, d).mul(wisps).mul(smoothstep(0, 0.08, age)).mul(float(1).sub(age).pow(1.3)).mul(0.3);
  const sprite = new THREE.Sprite(material);
  sprite.count = count;
  sprite.frustumCulled = false;
  return sprite;
}
