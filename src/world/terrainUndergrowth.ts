import * as THREE from 'three/webgpu';
import { LIGHT } from '../light/surroundings';
import {
  attribute, cameraPosition, cross, dFdx, dFdy, dot, float, floor, fract, fwidth, length, max, mix, normalize, positionGeometry, positionWorld, pow, sin, smoothstep, step, texture, transformNormalToView, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { SUN } from '../rendering/sun';
import { FoliageMaterial } from './foliageMaterial';
import { fbm, noise3 } from './noise';
import { AIR } from '../light/worldField';
import { gust } from './terrainGrass';
import { triplanar, type Grain } from './terrainMaterials';
import { scatter, SPOT, type Cell, type Footprint, type Lift } from './terrainMeadow';
import { bentAt, HANDOVER, placeSeed, PlantCards, plantKind, REAL_WITHIN, SLUNG, stature, treeKind } from './terrainPlants';
import { MOSS, type Sod } from './terrainSod';
import { fernShape, flowerShape, HEAD, heatherShape, litterShape, lumpShape, shrubShape, TREE_KINDS, TREE_SEED, treeShape, type TreeKind, vineShape } from './terrainSprigs';

/** Trees closer than this have every branch. */
const TREE_DETAIL = 42;
/** Fallen leaves lie under trees closer than this. */
const LITTER = 40, LITTER_KIND = 15;
/** Numbers per plant: x, y, z, size, turn, seed, tone, glow. */
const PLANT = 8;

type Vec3 = THREE.Node<'vec3'>;

/** All the plants of one shape near the camera, in one draw call. */
class Stand {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  private readonly values: Float32Array;
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private used = 0;

  constructor(shape: THREE.BufferGeometry, material: THREE.Material, private readonly most: number) {
    const geometry = new THREE.InstancedBufferGeometry();
    for (const [name, a] of Object.entries(shape.attributes)) geometry.setAttribute(name, a as THREE.BufferAttribute);
    if (shape.index) geometry.setIndex(shape.index);
    this.values = new Float32Array(most * PLANT);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.values, PLANT, 1);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('spot', new THREE.InterleavedBufferAttribute(this.buffer, 4, 0));
    geometry.setAttribute('look', new THREE.InterleavedBufferAttribute(this.buffer, 4, 4));
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false; // Culled one by one, before they get here.
    this.mesh.receiveShadow = true;
  }

  start(): void {
    this.used = 0;
  }

  /** False when there is no more room. */
  add(x: number, y: number, z: number, size: number, turn: number, seed: number, tone: number, glow: number): boolean {
    if (this.used >= this.most) return false;
    const at = this.used++ * PLANT, { values } = this;
    values[at] = x;
    values[at + 1] = y;
    values[at + 2] = z;
    values[at + 3] = size;
    values[at + 4] = turn;
    values[at + 5] = seed;
    values[at + 6] = tone;
    values[at + 7] = glow;
    return true;
  }

  finish(): void {
    this.mesh.geometry.instanceCount = this.used;
    this.mesh.visible = this.used > 0;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.used * PLANT);
    this.buffer.needsUpdate = true;
  }
}

/** Turn and size a plant, in the shader. */
function placed(): { root: Vec3; size: THREE.Node<'float'>; spin: (p: Vec3) => Vec3 } {
  const spot = attribute<'vec4'>('spot', 'vec4'), turn = attribute<'vec4'>('look', 'vec4').x;
  const [c, s] = [turn.cos(), turn.sin()];
  return {
    root: spot.xyz as unknown as Vec3, size: spot.w as unknown as THREE.Node<'float'>,
    spin: (p) => vec3(p.x.mul(c).add(p.z.mul(s)), p.y, p.z.mul(c).sub(p.x.mul(s))) as unknown as Vec3,
  };
}

/** Leaves, stalks, bark and flowers. sway is how much this kind of plant gives in the wind. crown: many flat sprays that must not show their edge. lying: flat on the ground, whose slope then stands in for tone and glow. */
function leafMaterial(sheet: THREE.Texture, grain: Grain, sway: number, crown: boolean, lying = false): THREE.Material {
  const { root, size, spin } = placed();
  const nature = attribute<'vec4'>('nature', 'vec4'), told = attribute<'vec4'>('look', 'vec4');
  const look = lying ? vec4(told.xy, 1, 0) : told;
  const seed = look.y;
  const range = length(root.sub(cameraPosition));

  const turned = spin(positionGeometry).mul(size);
  const level = max(float(1).sub(told.zw.dot(told.zw)), 0.1).sqrt();
  const shape = lying ? vec3(turned.x, turned.xz.dot(told.zw).negate().div(level).add(0.035), turned.z) as unknown as Vec3 : turned;
  const speed = length(AIR.wind);
  const push = gust(root.add(shape), grain);
  const leafy = float(1).sub(step(0.5, nature.z));
  const flutter = sin(AIR.time.mul(5.5).add(nature.w.mul(30)).add(positionGeometry.x.mul(25))).mul(leafy).mul(push).mul(0.12);
  const blow = push.add(sin(AIR.time.mul(1.4).add(seed.mul(40))).mul(0.18)).add(flutter).mul(speed.mul(0.075).min(0.7)).mul(sway);
  const wash = AIR.wash(root).mul(0.07).mul(sway);
  const moved = shape.add(vec3(AIR.wind.x, 0, AIR.wind.y).div(speed.add(0.01)).mul(blow).add(vec3(wash.x, 0, wash.y)).mul(nature.x).mul(size));

  const material = new FoliageMaterial({ side: THREE.DoubleSide, metalness: 0 });
  material.positionNode = root.add(moved);
  // Three kinds of flower lie side by side in the sheet.
  const flower = step(HEAD - 0.5, nature.z).mul(floor(seed.mul(2.999))).mul(256 / 2048);
  const place = varying(attribute<'vec2'>('uv', 'vec2').add(vec2(flower, 0)));
  const image = texture(sheet, place);
  // Mipmaps wear leaves away with distance, so the cut loosens to keep crowns full.
  const cut = varying(mix(float(0.5), float(0.27), smoothstep(14, 120, range)));
  const wood = varying(step(0.5, nature.z).mul(step(nature.z, 1.5)));
  const view = normalize(positionWorld.sub(cameraPosition));
  const broadside = dot(normalize(cross(dFdx(positionWorld), dFdy(positionWorld))), view).abs();
  const loose = crown ? cut.add(float(1).sub(smoothstep(0.2, 0.55, broadside)).mul(0.6)).add(smoothstep(0.015, 0.04, length(fwidth(place))).mul(3)) : cut;
  material.opacityNode = max(image.a.sub(loose).div(fwidth(image.a).max(0.03)).add(0.5).clamp(0, 1), step(0.5, wood));

  const normal = normalize(varying(spin(attribute<'vec3'>('normal', 'vec3'))));
  material.normalNode = transformNormalToView(normal);
  // Every plant leans to straw or to blue-green, and every spray in it differs a little.
  const warm = fract(seed.mul(7.3)).mul(crown ? 0.75 : 0.25), tone = nature.w;
  const varied = varying(vec3(warm.mul(0.26).add(0.84), tone.mul(0.1).add(0.9), float(1.06).sub(warm.mul(0.3))).mul(tone.mul(0.5).add(0.7)).mul(look.z));
  // Deep in a crown it is about four times as dark as on top of it.
  const light = varying(crown ? pow(nature.y, 1.35) : nature.y);
  const petal = varying(step(HEAD - 0.5, nature.z));
  // The scans are of glossy southern leaves. These stand in salt wind.
  const crisp = crown ? image.rgb.mul(image.rgb.dot(vec3(0.3, 0.6, 0.1)).mul(5).add(0.45).min(1.5)) : image.rgb;
  const dull = mix(vec3(dot(crisp, vec3(0.3, 0.6, 0.1))), crisp, crown ? 0.56 : 0.6).mul(crown ? vec3(0.94, 0.9, 0.74) : vec3(0.86, 0.84, 0.72));
  const colour = mix(dull, image.rgb, petal).mul(mix(mix(varied, vec3(1), petal.mul(0.85)), vec3(0.62, 0.6, 0.6), wood)).mul(light).toVar();
  material.colorNode = colour;
  material.roughnessNode = float(0.78);

  // A leaf lets about as much light through as it throws back, most of it straight on
  const through = max(dot(normal, SUN.direction).negate(), 0).mul(crown ? 0.08 : 0.16).add(pow(max(dot(view, SUN.direction), 0), 4).mul(crown ? 0.12 : 0.2)).add(0.015).mul(float(1).sub(wood));
  const glow = varying(look.w);
  material.emissiveNode = colour.mul(crown ? vec3(0.9, 0.86, 0.48) : vec3(0.95, 0.82, 0.34)).mul((SUN.colour as unknown as THREE.Node<'vec3'>).mul(LIGHT.sunShare(positionWorld)).mul(through)
    .add(LIGHT.fill(positionWorld, normal.negate() as THREE.Node<'vec3'>).mul(float(1).sub(wood)).mul(0.13))).mul(light)
    .add(vec3(0.1, 0.62, 0.58).mul(dot(image.rgb, vec3(0.6))).mul(glow).mul(light.mul(light)));
  return material;
}

/** Stones with moss on their backs, and cushions that are moss all through. */
function lumpMaterial(grain: Grain, sod: Sod): THREE.Material {
  const { root, size, spin } = placed();
  const look = attribute<'vec4'>('look', 'vec4');
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const flat = vec3(1, look.y.mul(0.5).add(0.6), fract(look.y.mul(9)).mul(0.5).add(0.7));
  material.positionNode = root.add(spin(positionGeometry.mul(flat) as unknown as Vec3).mul(size));
  const normal = normalize(varying(spin(attribute<'vec3'>('normal', 'vec3').div(flat) as unknown as Vec3)));
  const sharp = pow(normal.abs(), vec3(4)), weight = sharp.div(sharp.x.add(sharp.y).add(sharp.z)) as unknown as Vec3;
  const chips = triplanar(grain.fine, 2.6, weight), wool = triplanar(sod.moss, 1.7, weight).value;
  const cushion = varying(look.z);
  const share = smoothstep(0.35, 0.65, normal.y.mul(0.75).add(cushion.mul(1.2)).add(wool.a.sub(0.5).mul(0.7)).sub(0.12));
  const stone = mix(vec3(0.045, 0.043, 0.04), vec3(0.24, 0.225, 0.2), chips.value.b.mul(1.1).sub(0.08));
  const moss = MOSS.mul(wool.rgb.mul(2)).mul(wool.a.mul(0.9).add(0.5));
  // Dark where it meets the ground.
  const sit = varying(smoothstep(-0.12, 0.3, positionGeometry.y).mul(0.75).add(0.25));
  const colour = mix(stone, moss, share).mul(sit).toVar();
  const bumpy = normalize(normal.add(chips.push.mul(mix(float(0.55), float(0.35), share))));
  material.colorNode = colour;
  material.roughnessNode = mix(float(0.82), float(0.97), share);
  material.normalNode = transformNormalToView(bumpy);
  return material;
}

/** What grows wild in the grass. where returns a size for a place, or 0 for nothing there. */
interface Wild { stand: 'fern' | 'heather' | 'flower' | 'lump'; perMetre: number; reach: number; sink: number; where: (x: number, y: number, z: number, up: number, seed: number) => number }
const WILD: readonly Wild[] = [
  { stand: 'heather', perMetre: 0.3, reach: 75, sink: 0.03, where: (x, y, z, up, seed) => (up > 0.72 && fbm(x / 17, y / 17, z / 17, 21, 2) > 0.09 ? 0.45 + seed * 0.6 : 0) },
  { stand: 'fern', perMetre: 0.32, reach: 65, sink: 0.02, where: (x, y, z, up, seed) => (fbm(x / 13, y / 13, z / 13, 22, 2) > 0.13 + (up - 0.8) * 0.5 ? 0.2 + ((seed * 7.7) % 1) ** 1.6 * 1.15 : 0) },
  { stand: 'flower', perMetre: 0.55, reach: 32, sink: 0, where: (x, y, z, up, seed) => (up > 0.76 && noise3(x / 7, y / 7, z / 7, 23) > 0.18 ? 0.1 + ((seed * 5.3) % 1) ** 2 * 0.36 : 0) },
  { stand: 'lump', perMetre: 0.16, reach: 55, sink: 0.12, where: (x, y, z, _up, seed) => (noise3(x / 9, y / 9, z / 9, 24) > 0.05 ? 0.22 + seed ** 5 * 1.1 : 0) },
];

const sphere = new THREE.Sphere();

/** Trees, bushes, ferns, heather, flowers, moss and stones with real shape. Cards take over further out. */
export class Undergrowth extends THREE.Group {
  private readonly trees: Record<TreeKind, Stand[]>;
  private readonly litter: Stand;
  private readonly vines: Stand;
  private readonly shrubs: Stand[];
  private readonly low: Record<Wild['stand'], Stand>;
  private readonly all: Stand[];

  constructor(sheet: THREE.Texture, grain: Grain, sod: Sod) {
    super();
    const wood = leafMaterial(sheet, grain, 1, true), soft = leafMaterial(sheet, grain, 2.2, false);
    this.trees = Object.fromEntries(TREE_KINDS.map((kind) => [kind, [new Stand(treeShape(kind, TREE_SEED[kind], false), wood, 6), new Stand(treeShape(kind, TREE_SEED[kind], true), wood, 40)]])) as Record<TreeKind, Stand[]>;
    this.shrubs = [71, 72].map((seed, i) => new Stand(shrubShape(seed, i === 1), wood, 70));
    this.litter = new Stand(litterShape(), leafMaterial(sheet, grain, 0, false, true), 170);
    this.vines = new Stand(vineShape(91), wood, 26);
    this.low = {
      fern: new Stand(fernShape(81), soft, 170), heather: new Stand(heatherShape(82), soft, 380),
      flower: new Stand(flowerShape(83), soft, 200), lump: new Stand(lumpShape(84), lumpMaterial(grain, sod), 90),
    };
    this.all = [...Object.values(this.trees).flat(), this.litter, this.vines, ...this.shrubs, ...Object.values(this.low)];
    this.add(...this.all.map((s) => s.mesh));
  }

  /** cells: nearest first, with the distance from the camera to each. */
  update(camera: THREE.Vector3, frustum: THREE.Frustum, cards: PlantCards | undefined, cells: readonly { cell: Cell; distance: number }[], blocked: (cell: Cell) => readonly Footprint[], shade: (x: number, y: number, z: number) => number, lift: Lift): void {
    for (const s of this.all) s.start();
    const near: { distance: number; put: () => void }[] = [];
    cards?.eachNear(camera, (row, x, y, z, distance, turn) => {
      const [card, , , , high, , bright] = row, tall = high * stature(row);
      const kind = plantKind(card);
      if (card % 100 === SLUNG) return;
      const until = REAL_WITHIN[kind];
      if (distance >= until || !frustum.intersectsSphere(sphere.set(sphere.center.set(x, y + tall / 2, z), tall * 0.8))) return;
      const size = tall * (1 - THREE.MathUtils.smoothstep(distance, until * (1 - HANDOVER), until));
      const seed = placeSeed(x, z), glow = card >= 100 ? 1 : 0;
      near.push({ distance, put: () => {
        if (kind === 'tree') {
          const [full, simple] = this.trees[treeKind(card, seed)], bent = bentAt(seed);
          if (distance > TREE_DETAIL || !full!.add(x, y, z, size, bent, seed, bright, glow)) simple!.add(x, y, z, size, bent, seed, bright, glow);
        } else if (kind === 'vine') this.vines.add(x, y + tall - size, z, size, turn, seed, bright, glow);
        else if (kind === 'bush') this.shrubs[card % 2]!.add(x, y, z, size * 0.62, turn, seed, bright, glow);
        // The cards are drawn far too big, to be seen from the air. Up close these are plants a person can wade through.
        else if (glow || card % 100 === 10) this.low.fern.add(x, y, z, Math.min(size * 0.45, 1.9), turn, seed, bright, glow);
      } });
    });
    // When there are too many, the furthest go without.
    near.sort((a, b) => a.distance - b.distance).forEach((n) => n.put());

    WILD.forEach(({ stand, perMetre, reach, sink, where }, i) => {
      const kind = 8 + i, target = this.low[stand];
      for (const { cell, distance } of cells) {
        if (distance > reach) break;
        const plants = cell.scattered[kind] ??= grow(scatter(cell, kind, perMetre, blocked(cell), undefined, lift), where, sink, stand === 'lump');
        for (let k = 0; k < plants.length; k += PLANT) {
          const [x, y, z] = [plants[k]!, plants[k + 1]!, plants[k + 2]!], seed = plants[k + 5]!;
          const until = reach * (0.55 + 0.45 * ((seed * 91.7) % 1));
          const size = plants[k + 3]! * (1 - THREE.MathUtils.smoothstep(Math.hypot(x - camera.x, y - camera.y, z - camera.z), until * 0.8, until));
          if (size > 0.02) target.add(x, y, z, size, plants[k + 4]!, seed, plants[k + 6]!, 0);
        }
      }
    });
    for (const { cell, distance } of cells) {
      if (distance > LITTER) break;
      const patches = cell.scattered[LITTER_KIND] ??= strew(scatter(cell, LITTER_KIND, 0.42, blocked(cell), undefined, lift), shade);
      for (let k = 0; k < patches.length; k += PLANT) {
        const far = Math.hypot(patches[k]! - camera.x, patches[k + 1]! - camera.y, patches[k + 2]! - camera.z);
        const size = patches[k + 3]! * (1 - THREE.MathUtils.smoothstep(far, LITTER * 0.7, LITTER));
        if (size > 0.05) this.litter.add(patches[k]!, patches[k + 1]!, patches[k + 2]!, size, patches[k + 4]!, patches[k + 5]!, patches[k + 6]!, patches[k + 7]!);
      }
    }
    for (const s of this.all) s.finish();
  }
}

/** Fallen leaves, where there are trees above to drop them. They end with the slope of the ground. */
function strew(spots: Float32Array, shade: (x: number, y: number, z: number) => number): Float32Array {
  const out: number[] = [];
  for (let i = 0; i < spots.length; i += SPOT) {
    const [x, y, z, w] = [spots[i]!, spots[i + 1]!, spots[i + 2]!, spots[i + 3]!], seed = w % 1, deep = shade(x, y, z);
    // In the open only a few leaves have blown together here and there
    const size = deep > 0.12 + seed * 0.3 ? 1.1 + seed * 1.3 : (seed * 13.3) % 1 < 0.3 ? 0.35 + seed * 0.4 : 0;
    if (size) out.push(x, y, z, size, seed * 391, seed, spots[i + 4]!, spots[i + 5]!);
  }
  return new Float32Array(out);
}

/** Keep the places where something grows, as plants. The tone is brightness, but for lumps 1 is a moss cushion and 0 a stone. */
function grow(spots: Float32Array, where: Wild['where'], sink: number, lumps: boolean): Float32Array {
  const out: number[] = [];
  for (let i = 0; i < spots.length; i += SPOT) {
    const [x, y, z, w] = [spots[i]!, spots[i + 1]!, spots[i + 2]!, spots[i + 3]!], seed = w % 1;
    const size = where(x, y, z, spots[i + 6]!, seed);
    if (size) out.push(x, y - sink * size, z, size, seed * 391, seed, lumps ? +((seed * 57.3) % 1 < 0.15) : 1, 0);
  }
  return new Float32Array(out);
}
