import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, dot, float, length, max, mix, normalize, normalWorld, positionGeometry, positionLocal, positionWorld, pow, sin, smoothstep, step,
  texture, uniform, uv, varying, vec2, vec3,
} from 'three/tsl';
import { WILDNESS } from './terrainGrass';
import { AIR } from '../light/worldField';
import { SHADOW_ONLY_LAYER } from '../rendering/atmosphere';
import { SUN } from '../rendering/sun';
import { LIGHT } from '../light/surroundings';
import { Gaze } from './gaze';
import { FoliageMaterial } from './foliageMaterial';
import type { RockInstance } from './terrainRocks';
import { TREE_CARD, treePicture, type TreeKind } from './terrainSprigs';

/** Card, x, y, z, height, turn in degrees, brightness. Written by scatter.py, already shuffled. */
export type PlantRow = [number, number, number, number, number, number, number];

const GLOW = 100;
const VINES = 12;
/** Loops slung under an arch. These are always cards. */
export const SLUNG = 11;
/** Side of a plot of ground, in metres. */
const PLOT = 12;
const LIMIT = 5600;
const SHADOW_LIMIT = 1000;
/** Everything grows within this distance. Beyond it plants thin out, and the rest get a little larger. */
const FULL = 460;

/** Cards closer than this many metres shrink away, because terrainUndergrowth.ts draws the plant with real shape there. */
export const REAL_WITHIN = { tree: 165, bush: 95, low: 60, vine: 80 } as const;
/** The last part of that distance, as a share, over which one takes over from the other. */
export const HANDOVER = 0.12;

/** What a card stands for. */
export function plantKind(card: number): keyof typeof REAL_WITHIN {
  const kind = card % GLOW;
  return kind < 4 ? 'tree' : kind === 8 || kind === 10 ? 'low' : kind < 10 ? 'bush' : 'vine';
}

/** Trees of one kind and size would look planted. How tall this one stands, as a share of what its row says: some are saplings. */
export function stature([card, x, , z]: PlantRow): number {
  if (plantKind(card) !== 'tree') return 1;
  const luck = Math.abs(x * 3.7 + z * 11.3) % 1;
  return luck < 0.16 ? 0.24 + luck : 0.62 + luck * 0.5;
}

/** What a tree is, from its card and where it stands. */
export function treeKind(card: number, seed: number): TreeKind {
  const luck = (seed * 37.7) % 1;
  return luck < 0.08 ? 'snag' : card % 4 === 3 || luck > 0.86 ? 'pine' : card % 4 === 2 ? 'birch' : 'oak';
}

/** A number from 0 to 1 that belongs to a place, and the way the wind has bent the tree there, as a turn about the vertical. */
export const placeSeed = (x: number, z: number): number => Math.abs(x * 12.9898 + z * 78.233) % 1;
export const bentAt = (seed: number): number => -Math.atan2(AIR.wind.value.y, AIR.wind.value.x) + (seed - 0.5) * 1.1;

/** Atlas rectangle of a card, matching CARDS in pipeline/blender/terrain/plants.py. */
export function cardRect(card: number): [number, number, number, number] {
  if (card >= VINES) return [0.5 + (card - VINES) * 0.125, 0.5, 0.125, 0.5];
  if (card >= 10) return [(card - 10) * 0.25, 0.75, 0.25, 0.25];
  return [(card % 4) * 0.25, Math.floor(card / 4) * 0.25, 0.25, 0.25];
}

/** The share of plants to draw at a distance, in coarse steps so buffers are rarely rewritten. */
export function plantShare(distance: number): number {
  if (distance <= FULL) return 1;
  const share = (FULL / distance) ** 1.75;
  return Math.max(0.015, 2 ** (Math.round(Math.log2(share) * 3) / 3));
}

/** Three upright cards crossing at the middle, 1 tall and 1 wide, standing on y = 0. */
function crossedCards(): THREE.BufferGeometry {
  const position: number[] = [], normal: number[] = [], map: number[] = [], index: number[] = [];
  const n = new THREE.Vector3();
  for (let k = 0; k < 3; k++) {
    const x = Math.cos((k * Math.PI) / 3), z = Math.sin((k * Math.PI) / 3);
    for (const [s, t] of [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]] as const) {
      position.push(x * s, t, z * s);
      map.push(s + 0.5, 1 - t);
      // Lit like a rounded crown and not like a flat sheet of card.
      n.set(x * s * 1.6, t * 1.1 + 0.25, z * s * 1.6).normalize();
      normal.push(n.x, n.y, n.z);
    }
    index.push(...[0, 1, 2, 0, 2, 3].map((i) => i + k * 4));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(map, 2));
  geometry.setIndex(index);
  return geometry;
}

interface Host {
  rock: RockInstance;
  rows: PlantRow[];
  /** How many of the rows are shown now. */
  shown: number;
  /** World places of the rows, worked out when someone first comes near. */
  roots?: Float32Array | undefined;
}

/** Every tree, bush, fern and creeper in the terrain, in one draw call plus one for shadows. */
export class PlantCards extends THREE.Group {
  private readonly hosts: Host[] = [];
  /** Trees by the plots of ground their crowns reach over: x, y, z, how far. */
  private readonly trunks = new Map<string, [number, number, number, number][]>();
  private readonly drawn: THREE.InstancedMesh;
  /** Every plant that is shown somewhere, and how many: x, y, z, size, and within which distance it is hidden. drawn holds those in the picture. */
  private readonly placed: THREE.InstancedMesh;
  private readonly gaze = new Gaze();
  private shown = 0;
  private readonly casters: THREE.InstancedMesh;
  private readonly time = uniform(0);
  private assigned = '';

  constructor(sheet: THREE.Texture, sprigs: THREE.Texture) {
    super();
    const rect = varying(attribute<'vec4'>('rect', 'vec4'));
    const root = attribute<'vec4'>('root', 'vec4');
    const look = varying(attribute<'vec2'>('look', 'vec2'));
    // Trees show their own photographs, which lie in the other sheet.
    const tree = step(1.5, look.y), at = rect.xy.add(uv().mul(rect.zw));
    const image = mix(texture(sheet, at), texture(sprigs, at), tree);
    // Mipmaps thin leaves out with distance, so the cut-off loosens to keep crowns full.
    const range = length(positionWorld.sub(cameraPosition));
    const alpha = image.a.mul(range.div(1400).add(1).min(1.6));

    // Crowns sway from the root up, creepers from the top down.
    const hanging = attribute<'vec4'>('rect', 'vec4').z.lessThan(0.2).and(attribute<'vec2'>('look', 'vec2').y.lessThan(1.5));
    const free = hanging.select(float(1).sub(positionGeometry.y), positionGeometry.y);
    const phase = positionLocal.x.mul(0.05).add(positionLocal.z.mul(0.07));
    // They lean with each gust that passes, swing back slowly, and tremble while it lasts
    const blown = AIR.blow(positionLocal).mul(0.045).toVar(), strength = length(blown);
    const swing = vec3(sin(this.time.mul(1.3).add(phase)), 0, sin(this.time.mul(1.7).add(phase.mul(1.3))).mul(0.6)).mul(strength.mul(0.55).add(0.12));
    const tremble = vec3(sin(this.time.mul(9.1).add(positionLocal.y.mul(2.3))), sin(this.time.mul(7.3).add(positionLocal.x.mul(1.9))), sin(this.time.mul(8.3).add(positionLocal.z.mul(2.1)))).mul(strength.mul(0.1));
    const sway = vec3(blown.x, strength.mul(-0.12), blown.y).add(swing).add(tremble).mul(free.mul(free));

    const material = new FoliageMaterial({ side: THREE.DoubleSide, roughness: 0.85 });
    const real = root.w.greaterThan(0).select(smoothstep(root.w.mul(WILDNESS).mul(1 - HANDOVER), root.w.mul(WILDNESS), length(root.xyz.sub(cameraPosition))), float(1));
    material.positionNode = root.xyz.add(positionLocal.add(sway).sub(root.xyz).mul(real));
    // Darker at the root, where the crown shades itself, and on the side away from the sun. The picture is flat, so the
    // side comes from where a point stands in its crown, and lumps in the crown from noise that stands still in the world.
    const crown = hanging.select(float(0), float(1)), away = positionLocal.sub(root.xyz), wide = max(length(vec2(away.x, away.z)), 0.01);
    const flank = varying(dot(vec2(away.x, away.z).div(wide), normalize(vec2(SUN.direction.x, SUN.direction.z))).mul(positionGeometry.xz.length().mul(2)).mul(crown));
    const lumps = sin(positionWorld.x.mul(0.9).add(positionWorld.y.mul(0.7))).add(sin(positionWorld.y.mul(1.15).sub(positionWorld.z.mul(0.83)))).add(sin(positionWorld.z.mul(0.61).add(positionWorld.x.mul(0.47)).add(1.7))).div(3);
    const shade = mix(float(0.42), float(1.2), uv().y.oneMinus()).mul(flank.mul(0.5).add(1).max(0.45)).mul(lumps.mul(varying(crown)).mul(0.42).add(1));
    const lit = look.y.mul(float(1).sub(tree)); // By the moss of a grotto.
    const hue = look.x.mul(7.3).fract(); // Some plants straw-warm, some blue-green.
    // The sheet was drawn too green: real leaves in the mass are olive
    const drawn = mix(vec3(dot(image.rgb, vec3(0.2126, 0.7152, 0.0722))), image.rgb, 0.58).mul(vec3(1.05, 0.97, 0.84));
    // The photographs of trees already hold their own shade.
    const leaf = drawn.mul(tree.mul(1.5).add(1)).mul(look.x).mul(shade).mul(lit.mul(-0.75).add(1)).mul(vec3(hue.mul(0.3).add(0.86), 1, float(1.1).sub(hue.mul(0.3))));
    material.colorNode = leaf.mul(0.95);
    // Bites out of the edge of the crown, where the picture is already thin.
    material.opacityNode = alpha.sub(lumps.negate().max(0).mul(varying(crown)).mul(0.55));
    const view = normalize(positionWorld.sub(cameraPosition));
    const through = max(dot(normalWorld, SUN.direction).negate(), 0).mul(0.1).add(pow(max(dot(view, SUN.direction), 0), 4).mul(0.15)).mul(LIGHT.sunShare(positionWorld));
    // Grotto plants are ordinary foliage in shade, edged with light from the moss around them.
    const glow = vec3(0.1, 0.62, 0.58).mul(dot(image.rgb, vec3(0.33))).mul(lit).mul(uv().y.oneMinus().mul(0.55).add(0.1));
    material.emissiveNode = leaf.mul(vec3(0.74, 0.68, 0.3)).mul(SUN.colour).mul(through).add(glow);

    const caster = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, alphaTest: 0.42 });
    caster.opacityNode = alpha;

    const build = (count: number, m: THREE.Material) => {
      const geometry = crossedCards();
      geometry.setAttribute('rect', new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4));
      geometry.setAttribute('root', new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4));
      geometry.setAttribute('look', new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2));
      const mesh = new THREE.InstancedMesh(geometry, m, count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      this.add(mesh);
      return mesh;
    };
    this.drawn = build(LIMIT, material);
    this.drawn.receiveShadow = true;
    this.placed = build(LIMIT, material);
    this.placed.removeFromParent();
    this.casters = build(SHADOW_LIMIT, caster);
    this.casters.castShadow = true;
    this.casters.layers.set(SHADOW_ONLY_LAYER);
  }

  addHosts(rows: PlantRow[], rocks: RockInstance[]): void {
    if (rows.length) this.hosts.push(...rocks.map((rock) => ({ rock, rows, shown: 0 })));
  }

  /** Nothing grows here any more: a drum round a point, so many metres high above and below. For floors that are built on rock. */
  weed(at: THREE.Vector3, radius: number, high: number): void {
    for (const host of this.hosts) {
      if (host.rock.centre.distanceTo(at) > host.rock.radius + radius) continue;
      // Rows are shared by every rock of a kind, so this rock gets its own
      host.rows = host.rows.filter(([, x, y, z]) => {
        local.set(x, y, z).applyMatrix4(host.rock.matrix);
        return Math.hypot(local.x - at.x, local.z - at.z) > radius || Math.abs(local.y - at.y) > high;
      });
      host.roots = undefined;
      this.assigned = '';
    }
  }

  /** Root and height of every plant that stands up, within a distance of a point. */
  near(point: THREE.Vector3, reach: number): { root: THREE.Vector3; tall: number }[] {
    const out: { root: THREE.Vector3; tall: number }[] = [];
    for (const { rock, rows } of this.hosts) {
      if (rock.centre.distanceTo(point) > rock.radius + reach) continue;
      for (const [card, x, y, z, tall] of rows) {
        const root = new THREE.Vector3(x, y, z).applyMatrix4(rock.matrix);
        if (card % GLOW < VINES && root.distanceTo(point) < reach) out.push({ root, tall });
      }
    }
    return out;
  }

  /** Every plant shown within reach of the camera that has a real shape to swap to: the row, its place and its distance. */
  eachNear(camera: THREE.Vector3, visit: (row: PlantRow, x: number, y: number, z: number, distance: number, turn: number) => void): void {
    const reach = REAL_WITHIN.tree * WILDNESS.value;
    for (const host of this.hosts) {
      const { rock, rows, shown } = host;
      if (!shown || rock.centre.distanceTo(camera) > rock.radius + reach) continue;
      if (!host.roots) {
        host.roots = new Float32Array(rows.length * 3);
        rows.forEach((row, i) => {
          local.set(row[1], row[2], row[3]).applyMatrix4(rock.matrix).toArray(host.roots!, i * 3);
          if (i >= shown || plantKind(row[0]) !== 'tree') return;
          const wide = row[4] * stature(row) * 0.42;
          for (let u = Math.floor((local.x - wide) / PLOT); u <= Math.floor((local.x + wide) / PLOT); u++) {
            for (let w = Math.floor((local.z - wide) / PLOT); w <= Math.floor((local.z + wide) / PLOT); w++) {
              const key = `${u},${w}`, plot = this.trunks.get(key) ?? [];
              plot.push([local.x, local.y, local.z, wide]);
              this.trunks.set(key, plot);
            }
          }
        });
      }
      const turned = Math.atan2(rock.turn[1], rock.turn[0]);
      for (let i = 0; i < shown; i++) {
        const [x, y, z] = [host.roots[i * 3]!, host.roots[i * 3 + 1]!, host.roots[i * 3 + 2]!];
        const distance = Math.hypot(x - camera.x, y - camera.y, z - camera.z);
        if (distance < reach) visit(rows[i]!, x, y, z, distance, THREE.MathUtils.degToRad(rows[i]![5]) + turned);
      }
    }
  }

  /** How deep a place on the ground lies under a tree: 0 in the open, 1 at the trunk. */
  shade(x: number, y: number, z: number): number {
    let deep = 0;
    for (const [tx, ty, tz, wide] of this.trunks.get(`${Math.floor(x / PLOT)},${Math.floor(z / PLOT)}`) ?? []) {
      if (Math.abs(y - ty) < wide) deep = Math.max(deep, 1 - Math.hypot(x - tx, z - tz) / wide);
    }
    return deep;
  }

  private wildness = 1;

  /** Call after the rocks have been updated: it uses their distance and visibility. */
  update(camera: THREE.Camera, time: number): void {
    this.time.value = time;
    const shares = this.hosts.map(({ rock }) => (rock.visible ? plantShare(Math.max(rock.distance - rock.radius * 0.6, 0)) : 0));
    const key = shares.join();
    const fresh = key !== this.assigned;
    if (fresh) this.spread(shares);
    this.assigned = key;
    const other = this.wildness !== WILDNESS.value;
    this.wildness = WILDNESS.value;
    if (this.gaze.moved(camera) || fresh || other) this.pick();
  }

  /** Choose which plants of every rock are shown. */
  private spread(shares: readonly number[]): void {
    const wanted = this.hosts.reduce((sum, { rows }, i) => sum + Math.ceil(rows.length * shares[i]!), 0);
    const squeeze = Math.min(1, (LIMIT - this.hosts.length) / wanted);
    let shown = 0, cast = 0;
    const order = this.hosts.map((_, i) => i).sort((a, b) => this.hosts[a]!.rock.distance - this.hosts[b]!.rock.distance);
    for (const i of order) {
      const { rock, rows } = this.hosts[i]!;
      const share = shares[i]! * squeeze;
      const count = Math.ceil(rows.length * share);
      this.hosts[i]!.shown = share > 0 ? count : 0;
      const grow = Math.min(1.9, share ** -0.22);
      for (let k = 0; k < count && share > 0; k++) {
        place(this.placed, shown++, rock, rows[k]!, grow);
        if (cast < SHADOW_LIMIT && rock.distance < 1500 && rows[k]![0] < VINES) place(this.casters, cast++, rock, rows[k]!, grow);
      }
    }
    this.shown = shown;
    finish(this.casters, cast);
  }

  /** Draw those of them that lie in the picture, and not so near that they are drawn with real shape. */
  private pick(): void {
    const { eye } = this.gaze, [from, to] = [this.placed, this.drawn], matrices = from.instanceMatrix.array, root = from.geometry.attributes.root!.array;
    const copy = ['root', 'rect', 'look'].map((name) => ({ size: name === 'look' ? 2 : 4, from: from.geometry.attributes[name]!.array, to: to.geometry.attributes[name]!.array }));
    let used = 0;
    for (let i = 0; i < this.shown; i++) {
      const wide = matrices[i * 16 + 5]!;
      centre.set(root[i * 4]!, root[i * 4 + 1]! + wide / 2, root[i * 4 + 2]!);
      const hidden = root[i * 4 + 3]! * WILDNESS.value * (1 - HANDOVER) - 3;
      if (Math.hypot(root[i * 4]! - eye.x, root[i * 4 + 1]! - eye.y, root[i * 4 + 2]! - eye.z) < hidden || !this.gaze.sees(centre, wide)) continue;
      for (let k = 0; k < 16; k++) to.instanceMatrix.array[used * 16 + k] = matrices[i * 16 + k]!;
      for (const c of copy) for (let k = 0; k < c.size; k++) c.to[used * c.size + k] = c.from[i * c.size + k]!;
      used++;
    }
    finish(to, used);
  }
}

const helper = new THREE.Object3D();
const local = new THREE.Vector3(), centre = new THREE.Vector3();

function place(mesh: THREE.InstancedMesh, i: number, rock: RockInstance, row: PlantRow, grow: number): void {
  const [card, x, y, z, tall, turn, bright] = row;
  const kind = card % GLOW, what = plantKind(card);
  helper.position.copy(local.set(x, y, z).applyMatrix4(rock.matrix));
  let rect = cardRect(kind);
  if (what === 'tree') {
    const seed = placeSeed(local.x, local.z), size = tall * grow * stature(row);
    rect = treePicture(treeKind(card, seed));
    helper.rotation.y = bentAt(seed);
    helper.scale.set(size * TREE_CARD.wide, size * TREE_CARD.tall, size * TREE_CARD.wide);
  } else {
    const size = kind >= VINES ? tall : tall * grow;
    helper.rotation.y = THREE.MathUtils.degToRad(turn) + Math.atan2(rock.turn[1], rock.turn[0]);
    helper.scale.set((size * rect[2]) / rect[3], size, (size * rect[2]) / rect[3]);
  }
  helper.updateMatrix();
  mesh.setMatrixAt(i, helper.matrix);
  (mesh.geometry.attributes.root as THREE.InstancedBufferAttribute).setXYZW(i, helper.position.x, helper.position.y, helper.position.z, kind === SLUNG ? 0 : REAL_WITHIN[what]);
  (mesh.geometry.attributes.rect as THREE.InstancedBufferAttribute).setXYZW(i, ...rect);
  (mesh.geometry.attributes.look as THREE.InstancedBufferAttribute).setXY(i, bright, what === 'tree' ? 2 : card >= GLOW ? 1 : 0);
}

function finish(mesh: THREE.InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
  mesh.instanceMatrix.needsUpdate = mesh.geometry.attributes.rect!.needsUpdate = mesh.geometry.attributes.root!.needsUpdate = mesh.geometry.attributes.look!.needsUpdate = true;
}
