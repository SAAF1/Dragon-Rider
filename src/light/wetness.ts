import type * as THREE from 'three/webgpu';
import {
  abs, cameraPosition, clamp, dFdx, dFdy, dot, exp, float, floor, Fn, fract, hash, If, length, max, mix, normalize, positionWorld, sin, smoothstep,
  struct, transformNormalToView, vec2, vec3,
} from 'three/tsl';
import { AIR } from './worldField';

type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** A surface as it is when dry. Directions are in the world. */
export interface Dry {
  colour: Vec3;
  rough: Float;
  normal: Vec3;
  /** The same without its fine grain: water lies flatter than what it covers. */
  smooth: Vec3;
  /** 0..1: how readily it drinks water. Bare stone and old wood do, turf hides it, metal does not. */
  porous: Float | number;
}

const TAU = Math.PI * 2;
const Film = struct({ push: 'vec3', run: 'float', pool: 'float' });

/** Water running down a face in threads that halt, swell and slip on. X: how wet the thread leaves the place, Y: its slope sideways. */
const threads = (u: Float, v: Float, wide: number, tall: number, seed: number): Vec2 => {
  const bent = u.div(wide).add(sin(v.mul(0.9 / wide).add(seed)).mul(0.14)).add(sin(v.mul(0.37 / wide)).mul(0.2)).toVar();
  const column = floor(bent).toVar(), luck = hash(column.add(seed * 101 + 5000)).toVar();
  const beat = AIR.time.mul(luck.mul(0.05).add(0.06)).add(luck.mul(17));
  // Stick and slip: the front moves in jerks
  const front = beat.add(sin(beat.mul(TAU * 3)).mul(0.045));
  const behind = fract(v.div(tall).add(luck.mul(7)).add(front)).toVar();
  const off = fract(bent).sub(0.5).sub(luck.sub(0.5).mul(0.3)).toVar();
  const width = mix(float(0.05), float(0.2), smoothstep(0.09, 0, behind));
  const trail = smoothstep(width, width.mul(0.3), abs(off)).mul(smoothstep(1, 0.15, behind)).mul(smoothstep(0, 0.012, behind)).mul(smoothstep(0.25, 0.5, luck)).toVar();
  return vec2(trail, off.div(width).mul(trail).negate()) as Vec2;
};

/** Rings that drops leave on standing water, as a slope. */
const rings = (at: Vec2, size: number, seed: number): Vec2 => {
  const cell = floor(at.div(size)).toVar(), key = cell.x.mul(157).add(cell.y.mul(113)).add(seed * 1000 + 90000).toVar();
  const clock = AIR.time.mul(1.3).add(hash(key).mul(9)).toVar(), age = fract(clock);
  const again = key.add(floor(clock).mul(17));
  const off = fract(at.div(size)).sub(vec2(hash(again), hash(again.add(3))).mul(0.5).add(0.25)).toVar(), far = length(off).toVar();
  const wave = sin(far.sub(age.mul(0.42)).mul(58)).mul(smoothstep(0.07, 0.02, abs(far.sub(age.mul(0.42))))).mul(age.oneMinus());
  return off.div(max(far, 0.01)).mul(wave) as Vec2;
};

/**
 * What water does to a surface. wet: 0 dry, 0.4 damp, 1 streaming. The pores fill first, which darkens it; then a clear
 * film lies on top with a sharp shine of its own, pooling where the ground is level and running where it is steep.
 */
export function wetted(dry: Dry, wet: Float): { colour: Vec3; rough: Float; coat: Float; coatRough: Float; coatNormal: Vec3 } {
  const p = positionWorld;
  const film = Fn(() => {
    const push = vec3(0).toVar(), more = float(0).toVar(), pool = float(0).toVar();
    const range = length(p.sub(cameraPosition)).toVar();
    If(wet.greaterThan(0.12).and(range.lessThan(150)), () => {
      const up = dry.smooth.y, steep = smoothstep(0.86, 0.5, abs(up)).toVar();
      const sideways = abs(dry.smooth.x).greaterThan(abs(dry.smooth.z)).toVar();
      const u = sideways.select(p.z, p.x), v = p.y;
      const wide = threads(u, v, 0.62, 13, 1).mul(smoothstep(150, 60, range)).toVar(), slim = threads(u, v, 0.21, 5.5, 2).mul(smoothstep(45, 15, range)).toVar();
      const run = wide.add(slim.mul(0.7)).mul(steep).mul(smoothstep(0.12, 0.5, wet)).toVar();
      more.assign(run.x);
      push.assign(sideways.select(vec3(0, 0, 1), vec3(1, 0, 0)).mul(run.y).mul(0.4));
      // Hollows fill where the ground is level
      const hollow = sin(p.x.mul(0.83).add(sin(p.z.mul(0.61)).mul(1.7))).add(sin(p.z.mul(0.97).add(sin(p.x.mul(0.47)).mul(1.9)))).mul(0.25).add(0.5);
      pool.assign(smoothstep(0.96, 0.995, up).mul(smoothstep(0.12, 0.3, wet.mul(0.95).sub(hollow))));
      If(AIR.rain.greaterThan(0.02).and(range.lessThan(60)), () => {
        const drops = rings(p.xz as Vec2, 0.42, 1).add(rings(p.xz.add(7.7) as Vec2, 0.27, 2)).mul(AIR.rain).mul(smoothstep(60, 20, range));
        push.addAssign(vec3(drops.x, 0, drops.y).mul(pool.mul(0.75).add(0.25)).mul(smoothstep(0.7, 0.95, up)).mul(0.55));
      });
    });
    return Film(push, more, pool);
  })() as unknown as { get(name: string): THREE.Node };
  const push = film.get('push') as Vec3, run = film.get('run') as Float, pool = film.get('pool') as Float;

  const all = clamp(max(wet.add(run.mul(0.45)), pool), 0, 1).toVar();
  const drunk = all.mul(dry.porous);
  const grey = dot(dry.colour, vec3(0.2126, 0.7152, 0.0722));
  const colour = max(mix(vec3(grey), dry.colour, drunk.mul(0.3).add(1)), 0).mul(mix(float(1), float(0.42), drunk));
  const normal = normalize(mix(mix(dry.normal, dry.smooth, all.mul(0.55)), vec3(0, 1, 0), pool.mul(0.92)).add(push)).toVar();
  // A bumpy film further off is many small mirrors at once: together they shine like a rougher one
  const spread = dot(dFdx(normal), dFdx(normal)).add(dot(dFdy(normal), dFdy(normal))).mul(0.35).min(0.16);
  const sharp = mix(float(0.24), float(0.06), smoothstep(0.35, 0.95, all));
  return {
    colour: colour as Vec3,
    rough: dry.rough.mul(mix(float(1), float(0.68), all)) as Float,
    coat: smoothstep(0.28, 0.85, all).mul(0.6) as Float,
    coatRough: sharp.mul(sharp).add(spread).sqrt() as Float,
    coatNormal: normal as unknown as Vec3,
  };
}

/** Gives a physical material its film. facing: 0 where the surface as a whole turns from the sun, so no wet bump sparkles in the shade. */
export function pour(material: THREE.MeshPhysicalNodeMaterial, wet: ReturnType<typeof wetted>, towards?: { sun: Vec3; facing: Float }): void {
  material.colorNode = wet.colour;
  material.roughnessNode = wet.rough;
  material.clearcoatNode = wet.coat;
  material.clearcoatRoughnessNode = wet.coatRough;
  const n = wet.coatNormal;
  material.clearcoatNormalNode = transformNormalToView(towards ? normalize(n.sub(towards.sun.mul(max(dot(n, towards.sun), 0)).mul(towards.facing.oneMinus()))) as Vec3 : n);
}

/** Spray and waves keep everything near the water wet: streaming where the swell has just been, damp for some metres above. */
export function washed(swell: Float, ragged: Float): Float {
  const reach = swell.mul(4).add(2.2).add(ragged.mul(3));
  const lap = sin(AIR.time.mul(0.55).add(positionWorld.x.mul(0.11)).add(positionWorld.z.mul(0.09))).mul(0.5).add(0.5);
  return max(smoothstep(reach.add(lap.mul(1.6)), reach.mul(0.45).add(lap.mul(1.6)), positionWorld.y), exp(positionWorld.y.div(-13)).mul(0.5)) as Float;
}
