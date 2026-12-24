import * as THREE from 'three/webgpu';
import { LIGHT } from '../light/surroundings';
import {
  attribute, cameraPosition, cross, dot, float, floor, fract, fwidth, length, max, mix, normalize, positionWorld, pow, sin, smoothstep, step, texture, transformNormalToView, uniform, varying, vec2, vec3,
} from 'three/tsl';
import { AIR } from '../light/worldField';
import { SUN } from '../rendering/sun';
import { FoliageMaterial } from './foliageMaterial';
import { noise3, rng } from './noise';
import { THRIFT } from './thrift';
import { type Grain } from './terrainMaterials';
import { scatter, SPOT, type Cell, type Footprint } from './terrainMeadow';
import { inVertex, sodDrift, sodHold, swardShare, turfHue } from './terrainSod';

/**
 * One ring of grass, made of strips that carry half a dozen blades each. Close rings have fine short strips, far rings a
 * few broad ones, and each lies on top of the next. Clumps thin out between near and far, shrinking into the ground one
 * by one, so there is never an edge to see.
 */
interface Ring { strips: number; joints: number; spread: number; perMetre: number; near: number; far: number; tall: number; wide: number;
  /** Nothing closer than this. */
  from: number;
  /** How much of the thinning this ring takes when there is too much grass in view. Close grass matters most. */
  yields: number }
const RINGS: readonly Ring[] = [
  { strips: 7, joints: 1, spread: 0.24, perMetre: 10, near: 4, far: 16, tall: 0.46, wide: 0.17, from: 0, yields: 0.6 },
  { strips: 6, joints: 1, spread: 0.5, perMetre: 2.4, near: 12, far: 55, tall: 0.52, wide: 0.3, from: 0, yields: 1.1 },
  { strips: 5, joints: 0, spread: 1.0, perMetre: 0.75, near: 70, far: 190, tall: 0.62, wide: 0.66, from: 16, yields: 1.3 },
];
const STRIPS = 8;
/** Triangles of grass in view at most. The rings draw in when there would be more. */
export const GRASS_LIMIT = 100_000;

export const clumpTriangles = RINGS.map((r) => r.strips * (r.joints + 1) * 2);

/** Flat strips: how far up, which side, and which of the pictures. The shader bends them. */
function clump({ strips, joints, spread }: Ring, seed: number): THREE.InstancedBufferGeometry {
  const random = rng(seed);
  const root: number[] = [], along: number[] = [], index: number[] = [];
  for (let b = 0; b < strips; b++) {
    const angle = (b + random()) * 2.39996, away = spread * Math.sqrt((b + 0.5) / strips), heading = angle + (random() - 0.5) * 2.4, own = random();
    const first = along.length / 2;
    for (let j = 0; j <= joints + 1; j++) {
      for (const side of [-1, 1]) {
        root.push(Math.cos(angle) * away, Math.sin(angle) * away, heading, own);
        along.push(j / (joints + 1), side);
      }
      if (j) index.push(...[-2, -1, 0, 0, -1, 1].map((k) => first + j * 2 + k));
    }
  }
  const geometry = new THREE.InstancedBufferGeometry();
  // Never read, but three.js wants a position.
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((along.length / 2) * 3), 3));
  geometry.setAttribute('root', new THREE.Float32BufferAttribute(root, 4));
  geometry.setAttribute('along', new THREE.Float32BufferAttribute(along, 2));
  geometry.setIndex(index);
  return geometry;
}

const TAU = Math.PI * 2;

/** How hard the wind pushes at a place, from 0 to about 1: the world's gusts, and the ripples that each one sends through the blades. */
export function gust(p: THREE.Node<'vec3'>, grain: Grain): THREE.Node<'float'> {
  const ripple = inVertex(grain.fine, p.xz.sub(AIR.travel).div(34)).b.sub(0.3).mul(1.9).max(0.08);
  return AIR.gust(p.xz as THREE.Node<'vec2'>).mul(ripple.mul(1.1).add(0.35)) as unknown as THREE.Node<'float'>;
}

/** Long tussocks, short cropped places, and thin or bald spots between them. */
function sward(x: number, y: number, z: number, luck: number, shade: number): number {
  const tuft = noise3(x / 0.62, y / 0.62, z / 0.62, 63);
  const v = noise3(x / 1.9, y / 1.9, z / 1.9, 61) * 0.45 + noise3(x / 8.5, y / 8.5, z / 8.5, 62) * 0.55 + tuft * 0.42 - shade * 0.7;
  // Thin places have fewer and shorter clumps, and so does the ground under trees.
  return luck > (v + 0.55) * 3 ? 0 : THREE.MathUtils.clamp(v * 0.95 + 0.52, 0.04, 1);
}

/** Grass blades round the camera, wherever the ground is drawn as turf. */
export class Grass extends THREE.Group {
  private readonly rings: { ring: Ring; mesh: THREE.Mesh<THREE.InstancedBufferGeometry>; spots: Float32Array; buffer: THREE.InstancedInterleavedBuffer }[];
  /** Below 1 where there is more grass than the budget allows: it grows thinner, and not as far out. */
  private readonly plenty = uniform(1);

  constructor(grain: Grain, blades: THREE.Texture) {
    super();
    this.rings = RINGS.map((ring, i) => {
      const geometry = clump(ring, 400 + i);
      const spots = new Float32Array(Math.ceil(GRASS_LIMIT / clumpTriangles[i]!) * SPOT);
      const buffer = new THREE.InstancedInterleavedBuffer(spots, SPOT, 1);
      buffer.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute('spot', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
      geometry.setAttribute('lie', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
      geometry.instanceCount = 0;
      const mesh = new THREE.Mesh(geometry, this.material(ring, grain, blades));
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      this.add(mesh);
      return { ring, mesh, spots, buffer };
    });
  }

  private material(ring: Ring, grain: Grain, blades: THREE.Texture): THREE.Material {
    const { time, wind } = AIR;
    const spot = attribute<'vec4'>('spot', 'vec4'), lie = attribute<'vec4'>('lie', 'vec4');
    const root = attribute<'vec4'>('root', 'vec4'), along = attribute<'vec2'>('along', 'vec2');
    const seed = fract(spot.w), rank = floor(spot.w).div(1000);
    const t = along.x, side = along.y;
    // Each clump is turned its own way, and every blade in it is a different size.
    const own = fract(root.w.add(seed.mul(7.31))), other = fract(root.w.mul(5.7).add(seed.mul(13.7)));
    const turn = seed.mul(TAU * 9);
    const [c, s] = [turn.cos(), turn.sin()];
    const flat = vec2(root.x.mul(c).sub(root.y.mul(s)), root.x.mul(s).add(root.y.mul(c)));
    const slope = vec3(lie.x, max(float(1).sub(lie.x.mul(lie.x)).sub(lie.y.mul(lie.y)), 0.1).sqrt(), lie.y);
    const foot = spot.xyz.add(vec3(flat.x, flat.dot(lie.xy).negate().div(slope.y).sub(0.015), flat.y)).toVar();

    const range = length(spot.xyz.sub(cameraPosition));
    const order = rank.div(pow(this.plenty, float(ring.yields)));
    const last = mix(float(ring.far), float(ring.near), order).mul(this.plenty.mul(0.5).add(0.5));
    const drift = sodDrift(spot.xyz as unknown as THREE.Node<'vec3'>, grain, inVertex);
    const share = swardShare(sodHold(foot, lie.z as unknown as THREE.Node<'float'>, drift, grain, inVertex));
    const lush = lie.w;
    const grow = float(1).sub(smoothstep(last.mul(0.72), last, range)).mul(float(1).sub(smoothstep(0.93, 1, order))).mul(ring.from ? smoothstep(ring.from, ring.from * 1.8, range) : float(1)).mul(smoothstep(0.05, 0.6, share));
    const tall = float(ring.tall).mul(lush.mul(1.3).add(0.42)).mul(own.mul(0.75).add(0.55)).mul(grow);

    // The tip leans over in its own direction, and the wind pushes the whole blade further.
    const heading = root.z.add(turn);
    const lean = vec2(heading.cos(), heading.sin());
    const push = gust(foot, grain);
    const flutter = sin(time.mul(other.mul(3).add(5)).add(seed.mul(40))).mul(0.1).mul(push);
    const speed = length(wind);
    const blow = wind.div(speed.add(0.01)).mul(push.mul(speed.mul(0.11).min(1.1)).add(flutter)).add(AIR.wash(foot).mul(0.16));
    const bend = lean.mul(other.mul(0.75).add(0.18)).add(blow).toVar();
    const swing = bend.div(max(length(bend).div(1.25), 1)); // Never flat on the ground.
    const over = length(swing);
    const spine = (at: THREE.Node<'float'>) => vec3(swing.x.mul(at).mul(at), at.sub(over.mul(over).mul(0.33).mul(at).mul(at)), swing.y.mul(at).mul(at)).mul(tall);
    // Strips turn a little to face the viewer, so none vanish edge on, and spread out towards the tips.
    const toEye = normalize(cameraPosition.sub(foot));
    const across = normalize(cross(vec3(0, 1, 0), toEye));
    const edge = vec3(heading.sin().negate(), 0, heading.cos());
    const facing = normalize(edge.add(across.mul(step(0, dot(edge, across)).mul(2).sub(1)).mul(0.8)));
    const half = float(ring.wide).mul(smoothstep(1, 11, range).mul(0.4).add(0.6)).mul(own.mul(0.5).add(0.75)).mul(0.5).mul(t.mul(0.35).add(0.85)).mul(step(0.001, grow));
    const place = foot.add(spine(t as unknown as THREE.Node<'float'>)).add(facing.mul(side.mul(half)));

    const material = new FoliageMaterial({ side: THREE.DoubleSide, metalness: 0 });
    material.positionNode = place;

    // Red: tone of the blade. Green: across it. Blue: how far up it. Alpha: distance to its edge.
    const strip = floor(fract(own.mul(3.3).add(seed.mul(17))).mul(STRIPS));
    const image = texture(blades, varying(vec2(strip.add(side.mul(0.5).add(0.5)).div(STRIPS), float(1).sub(t))));
    // Small in the distance, blades would fade out of the mipmaps. Let them grow a little fatter there.
    const inside = image.a.sub(varying(mix(float(0.5), float(0.27), smoothstep(5, 60, range))));
    material.opacityNode = inside.div(fwidth(image.a).max(0.02)).add(0.5).clamp(0, 1);
    const up = image.b.mul(varying(t).mul(0.5).add(0.5));

    // Lit mostly like the ground it grows from, so it has no sparkle and no dark side, with a rounded face up close.
    const rise = normalize(vec3(swing.x.mul(t).mul(2), 1, swing.y.mul(t).mul(2)));
    const face = cross(facing, rise);
    const outward = varying(face.mul(step(0, dot(face, toEye)).mul(2).sub(1)));
    const close = varying(float(1).sub(smoothstep(6, 40, range)));
    const round = varying(facing).mul(image.g.sub(0.5).mul(1.6));
    const normal = normalize(varying(mix(slope, vec3(0, 1, 0), 0.5)).add(outward.add(round).mul(close.mul(0.6).add(0.12))));
    material.normalNode = transformNormalToView(normal);

    const hue = varying(turfHue(foot, grain, inVertex));
    const tone = fract(image.r.add(varying(own.mul(3.7).add(seed.mul(3)))));
    const vary = mix(vec3(0.68, 0.78, 0.8), vec3(1.36, 1.24, 1.0), tone);
    // Some blades are dead, and many are dry at the tip.
    const dead = smoothstep(0.88, 0.92, tone).add(smoothstep(0.6, 1, image.b).mul(smoothstep(0.35, 0.6, tone)).mul(0.6)).min(1).mul(close.mul(0.6).add(0.4));
    const blade = mix(hue.mul(vary), vec3(0.33, 0.25, 0.11).mul(image.r.mul(0.5).add(0.6)), dead.mul(0.6));
    // Deep in the sward little light gets in.
    const shade = mix(varying(mix(float(0.17), float(0.75), smoothstep(16, 60, range))), close.mul(0.2).add(1.05), pow(up, 0.8));
    const colour = mix(vec3(dot(blade, vec3(0.3, 0.6, 0.1))), blade, 0.88).mul(shade).toVar();
    material.colorNode = colour;
    material.roughnessNode = varying(mix(float(0.6), float(0.95), smoothstep(4, 30, range)));

    const view = normalize(positionWorld.sub(cameraPosition));
    const through = pow(max(dot(view, SUN.direction), 0), 4).mul(up.mul(0.85).add(0.15)).mul(0.11).add(up.mul(0.02)).mul(close.mul(0.5).add(0.5));
    // A thin blade also passes on what falls on its far side, from sky, cloud and rock all round
    const around = varying(LIGHT.fill(foot.add(vec3(0, 0.6, 0)) as THREE.Node<'vec3'>, vec3(0, 1, 0))).mul(up.mul(0.75).add(0.1)).mul(0.1);
    material.emissiveNode = colour.mul(vec3(1.02, 1, 0.5)).mul((SUN.colour as unknown as THREE.Node<'vec3'>).mul(through).mul(LIGHT.sunShare(positionWorld)).add(around));
    return material;
  }

  /** Fill the rings from the cells in view, nearest rings first. cells: with the distance from the camera to each. */
  update(cells: readonly { cell: Cell; distance: number }[], blocked: (cell: Cell) => readonly Footprint[], shade: (x: number, y: number, z: number) => number): void {
    const lots = this.rings.map(({ ring }, kind) => cells.filter(({ cell, distance }) => distance < ring.far && distance + cell.radius * 2 > ring.from)
      .map(({ cell, distance }) => ({ all: cell.scattered[kind] ??= scatter(cell, kind, ring.perMetre * (1 - 0.72 * cell.damp), blocked(cell), (x, y, z, luck) => sward(x, y, z, luck, shade(x, y, z)) * (1 - 0.8 * cell.damp)), distance })));
    const take = (all: Float32Array, distance: number, { near, far, yields }: Ring, scale: number) =>
      Math.ceil((all.length / SPOT) * scale ** yields * THREE.MathUtils.clamp((far - distance / (scale * 0.5 + 0.5)) / (far - near), 0, 1));
    const triangles = (scale: number) => lots.reduce((sum, lot, kind) =>
      sum + clumpTriangles[kind]! * lot.reduce((n, { all, distance }) => n + take(all, distance, RINGS[kind]!, scale), 0), 0);
    // It thins at once when there is too much in view, and grows back slowly when there is room again.
    let scale = Math.min(1, this.plenty.value * 1.01);
    while (scale > 0.1 && triangles(scale) > GRASS_LIMIT * THRIFT.share) scale *= 0.96;
    this.plenty.value = scale;

    this.rings.forEach(({ ring, mesh, spots, buffer }, kind) => {
      let used = 0;
      for (const { all, distance } of lots[kind]!) {
        const count = take(all, distance, ring, scale) * SPOT;
        if (used + count > spots.length) break;
        spots.set(all.subarray(0, count), used);
        used += count;
      }
      mesh.geometry.instanceCount = used / SPOT;
      mesh.visible = used > 0;
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0, used);
      buffer.needsUpdate = true;
    });
  }
}
