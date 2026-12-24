import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, cameraViewMatrix, clamp, color, dot, exp, float, fract, instancedBufferAttribute, length, luminance, max, mix, mx_noise_float, normalMap, normalWorldGeometry, normalize,
  positionLocal, positionWorld, sin, smoothstep, step, texture, uniform, uv, vec3, type vec4,
} from 'three/tsl';
import { pour, washed, wetted } from '../light/wetness';
import { AIR } from '../light/worldField';
import { SWELL } from '../rendering/sea';
import { SHADOW_ONLY_LAYER } from '../rendering/atmosphere';
import { LIGHT } from '../light/surroundings';
import { loadAsset, pickLod } from './assets';
import { RockLods } from './terrainRocks';

/** The two building kits. Each is one file with one set of textures, shared by every piece in it. */
type KitName = 'arch_timber' | 'arch_stone';

/** Both sheets keep their glowing strip (windows, lanterns, coals) at the very bottom of the picture (texture v). */
const GLOW_BELOW = 0.984;

/** Shared by every moving part of the kits. */
export const windTime = uniform(0);
/** Firelight that the lit Wind-Beacon throws on nearby stone. Strength 0 is dormant. */
export const beaconFire = { at: uniform(new THREE.Vector3()), strength: uniform(0) };

export interface Kit {
  name: KitName;
  material: THREE.MeshStandardNodeMaterial;
  cloth: THREE.MeshStandardNodeMaterial;
  piece(name: string, lod: number): THREE.Mesh;
}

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
  return {
    name,
    material: kitMaterial(name, source, false),
    cloth: kitMaterial(name, source, true),
    piece(piece, lod) {
      const mesh = pieces.get(`${piece}_LOD${lod}`);
      if (!mesh) throw new Error(`${piece}_LOD${lod} is missing from ${name}`);
      return mesh;
    },
  };
}

/** Mirrors review_material in pipeline/blender/arch/mesh.py: vertex colour is AO, moss, tint. */
function kitMaterial(name: KitName, source: THREE.MeshStandardMaterial, cloth: boolean): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshPhysicalNodeMaterial({
    map: source.map, normalMap: source.normalMap, side: cloth ? THREE.DoubleSide : THREE.FrontSide,
  });
  const masks = attribute<'vec4'>('color', 'vec4');
  const base = texture(source.map!).rgb;
  const orm = texture(source.roughnessMap!);
  const scale = name === 'arch_timber' ? 0.9 : 0.24;
  const patch = mx_noise_float(positionWorld.mul(scale)).mul(0.35)
    .add(mx_noise_float(positionWorld.mul(scale * 0.21)).mul(0.35)).add(0.5);
  // Rain streaks: noise that is stretched downwards.
  const thin = name === 'arch_timber' ? 1.3 : 0.35;
  const rain = mx_noise_float(positionWorld.mul(vec3(thin, thin * 0.07, thin))).mul(0.5).add(0.5);
  const shade = masks.r.mul(orm.r);
  // Every stone and board has its own tint value; a second use of that number gives it its own hue as well.
  const swing = sin(masks.b.mul(61)).mul(name === 'arch_stone' ? 0.075 : 0.06);
  const varied = base.mul(vec3(swing.add(1), swing.mul(0.1).add(1), swing.mul(-1.3).add(1)));
  // Sun and salt bleach what is exposed, in the same downward streaks. AO keeps it out of the corners.
  const bleached = clamp(rain.mul(3.2).sub(1.15), 0, 1).mul(masks.r).mul(name === 'arch_timber' ? 0.4 : 0.3);
  const aged = mix(varied, vec3(1.36, 1.3, 1.18).mul(luminance(varied)), bleached);
  const lift = name === 'arch_timber' ? vec3(0.98, 0.79, 0.61) : vec3(1);
  const weathered = name === 'arch_timber' ? mix(aged, vec3(luminance(aged)), 0.12) : aged;
  const worn = weathered.mul(lift).mul(shade).mul(masks.b.mul(1.9).add(0.25)).mul(patch.mul(0.8).add(0.7)).mul(rain.mul(0.64).add(0.78));
  const grow = masks.g.mul(normalWorldGeometry.y.mul(0.45).add(0.55)).add(patch.mul(1.6).sub(0.8));
  const mossy = smoothstep(0.38, 0.72, grow).mul(step(0.02, masks.g)).mul(0.85);
  const moss = color(0x5d6130).mul(luminance(base).mul(4).add(0.35)).mul(masks.r);
  const albedo = mix(worn, moss, mossy);
  // Eaves and floors above keep the rain off: what sees little sky stays dry
  const open = masks.r.mul(normalWorldGeometry.y.mul(0.5).add(0.75));
  const wet = max(AIR.soaked(normalWorldGeometry.y as THREE.Node<'float'>, open as THREE.Node<'float'>), washed(SWELL, patch as THREE.Node<'float'>).mul(0.85));
  const grained = normalMap(texture(source.normalMap!)).transformDirection(cameraViewMatrix);
  pour(material, wetted({
    colour: albedo as unknown as THREE.Node<'vec3'>, rough: mix(orm.g, float(0.95), mossy) as THREE.Node<'float'>, normal: grained as unknown as THREE.Node<'vec3'>, smooth: normalWorldGeometry,
    porous: name === 'arch_timber' ? 0.85 : 0.75,
  }, wet as THREE.Node<'float'>));
  material.metalnessNode = orm.b;

  const glow = base.mul(step(0.5, masks.a)).mul(3.5);
  if (name === 'arch_stone') {
    const toFire = beaconFire.at.sub(positionWorld);
    const facing = clamp(dot(normalWorldGeometry, normalize(toFire)).mul(0.6).add(0.4), 0, 1);
    const reach = exp(length(toFire).mul(-0.022));
    material.emissiveNode = glow.add(albedo.mul(color(0xffb765)).mul(facing.mul(reach).mul(beaconFire.strength)));
  } else {
    material.emissiveNode = glow;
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

/** Join placed pieces into one geometry in world space, relative to origin. */
export function mergePieces(kit: Kit, items: Placed[], lod: number, origin: THREE.Vector3, slack = false): THREE.BufferGeometry {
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
      if (slack) loose[at] = p.distanceTo(start);
      p.sub(origin).toArray(position, at * 3);
      normal.set([n.x * 127, n.y * 127, n.z * 127, 0], at * 4);
      map[at * 2] = gu!.getX(k);
      map[at * 2 + 1] = gu!.getY(k);
      // Marked per vertex, not worked out per pixel: on thin slivers the interpolated texture position overshoots.
      const glowing = gu!.getY(k) > GLOW_BELOW ? 255 : 0;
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

/** Pieces thinner than a pixel of the landscape's shadow map, which is about a metre. */
const SLIGHT = new Set(['rail', 'lantern', 'bridge', 'rack', 'props', 'flagpole']);

const frustum = new THREE.Frustum(), projection = new THREE.Matrix4(), sphere = new THREE.Sphere();

/**
 * All the buildings of a zone, one instanced mesh per model and level of detail. Each piece is culled and picks its
 * level on its own. One simplified mesh casts the shadow of the whole group.
 *
 * Not a BatchedMesh: WebGPU has no multi-draw, so three.js would issue one draw call for every visible piece.
 */
export class Buildings extends THREE.Group {
  private readonly pieces: { model: THREE.InstancedMesh[]; matrix: THREE.Matrix4; centre: THREE.Vector3; radius: number; level: number }[] = [];
  private readonly drawn: THREE.InstancedMesh[] = [];

  /** switchAt: metres at which the next level starts. Pieces under a few pixels at hideAt times their size are skipped. */
  constructor(kit: Kit, items: Placed[], private readonly switchAt: readonly number[], private readonly hideAt = 260) {
    super();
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
        model = [...switchAt, 0].map((_, lod) => {
          const mesh = new THREE.InstancedMesh(mergePieces(kit, [self], lod, new THREE.Vector3()), kit.material, copies);
          mesh.receiveShadow = true;
          mesh.frustumCulled = false; // Culled per piece below.
          mesh.count = 0;
          mesh.visible = false;
          return mesh;
        });
        models.set(key, model);
        this.drawn.push(...model);
      }
      const bounds = model[0]!.geometry.boundingSphere!.clone().applyMatrix4(matrix);
      this.pieces.push({ model, matrix, centre: bounds.center, radius: bounds.radius, level: -1 });
    }
    const middle = new THREE.Box3().setFromPoints(this.pieces.map((p) => p.centre)).getCenter(new THREE.Vector3());
    const caster = shadowOnly(new THREE.Mesh(mergePieces(kit, items.filter((i) => !SLIGHT.has(i.piece)), switchAt.length, middle), new THREE.MeshBasicNodeMaterial()));
    caster.position.copy(middle);
    this.add(...this.drawn, caster);
  }

  /** Every piece at its simplest, for collisions. */
  solids(): { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] {
    return this.pieces.map(({ model, matrix }) => ({ geometry: model.at(-1)!.geometry, matrix }));
  }

  /** The ball round every piece, for whoever needs to keep clear of them. */
  bounds(): { centre: THREE.Vector3; radius: number }[] {
    return this.pieces.map(({ centre, radius }) => ({ centre, radius }));
  }

  update(camera: THREE.Camera): void {
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    let changed = false;
    for (const p of this.pieces) {
      const distance = Math.max(0, p.centre.distanceTo(camera.position) - p.radius);
      const seen = distance <= p.radius * this.hideAt && frustum.intersectsSphere(sphere.set(p.centre, p.radius));
      const level = seen ? pickLod(distance, this.switchAt) : -1;
      changed ||= level !== p.level;
      p.level = level;
    }
    if (!changed) return;
    for (const mesh of this.drawn) mesh.count = 0;
    for (const p of this.pieces) {
      const mesh = p.model[p.level];
      mesh?.setMatrixAt(mesh.count++, p.matrix);
    }
    for (const mesh of this.drawn) {
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

/** All the flags of a zone in one mesh that the wind moves. Too thin and small to be worth a shadow. */
export function flags(kit: Kit, items: Placed[], lod = 1): THREE.Mesh {
  const middle = items.reduce((sum, f) => sum.add(new THREE.Vector3().setFromMatrixPosition(f.matrix)), new THREE.Vector3()).divideScalar(items.length);
  const mesh = new THREE.Mesh(mergePieces(kit, items, lod, middle, true), kit.cloth);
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
