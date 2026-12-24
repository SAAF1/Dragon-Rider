import * as THREE from 'three/webgpu';
import { float, max, mix, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import { loadTexture } from '../rendering/ktx2';
import type { Grain } from './terrainMaterials';

type Float = THREE.Node<'float'>;
type Vec3 = THREE.Node<'vec3'>;

/** Turf, moss and soil. Each holds how a spot differs from the average (0.5 is no difference), and its height. */
export interface Sod {
  sward: THREE.Texture;
  moss: THREE.Texture;
  soil: THREE.Texture;
  /** Red and green: turf. Blue and alpha: moss. */
  normal: THREE.Texture;
  /** Eight strips of a few grass blades each. See blades() in sod.py. */
  blades: THREE.Texture;
}

let shared: Promise<Sod> | undefined;

/** Loaded once for everything that uses them. */
export function sodTextures(): Promise<Sod> {
  return shared ??= loadSod();
}

async function loadSod(): Promise<Sod> {
  const [sward, moss, soil, normal, blades] = await Promise.all([
    loadTexture('terrain_sward'), loadTexture('terrain_moss'), loadTexture('terrain_soil'), loadTexture('terrain_sod_normal'), loadTexture('terrain_blades'),
  ]);
  return { sward, moss, soil, normal, blades };
}

/** Colours in linear light, before the textures vary them. */
const LUSH = vec3(0.096, 0.1, 0.036);
const DEEP = vec3(0.048, 0.054, 0.022);
const STRAW = vec3(0.265, 0.205, 0.082);
export const MOSS = vec3(0.08, 0.082, 0.026);
export const SOIL = vec3(0.06, 0.044, 0.03);

/** Vertex shaders have no screen to measure, so they must name the mipmap they want. */
type Sampler = (map: THREE.Texture, at: THREE.Node<'vec2'>) => THREE.Node<'vec4'>;
export const inFragment: Sampler = (map, at) => texture(map, at) as unknown as THREE.Node<'vec4'>;
export const inVertex: Sampler = (map, at) => texture(map, at).level(float(0)) as unknown as THREE.Node<'vec4'>;

/** Colour of the grass at a place, from fresh green to straw. Blades and the ground under them both use it. */
export function turfHue(p: Vec3, grain: Grain, sample: Sampler): Vec3 {
  const slow = sample(grain.fine, p.xz.div(173)).b;
  const patch = sample(grain.fine, p.zx.div(47)).b;
  const spot = sample(grain.fine, p.xz.div(13)).b;
  const green = mix(DEEP, LUSH, smoothstep(0.3, 0.62, patch.mul(0.65).add(spot.mul(0.35))));
  return mix(green, STRAW, smoothstep(0.42, 0.78, slow.mul(0.5).add(spot.mul(0.5))).mul(0.62)) as unknown as Vec3;
}

/** Slow swell in the height at which rock gives way to soil and turf, so the edge wanders. */
export function sodDrift(p: Vec3, grain: Grain, sample: Sampler): Float {
  return sample(grain.fine, vec2(p.x.add(p.y.mul(0.9)), p.z.sub(p.y.mul(0.7))).div(310)).b as unknown as Float;
}

/** Sea spray keeps the lowest rock bare. */
export function sodDamp(p: Vec3, drift: Float): Float {
  return float(1).sub(smoothstep(2, 30, p.y.sub(drift.mul(16)).add(4))) as unknown as Float;
}

/**
 * How well soil holds at a place, from the slope (the normal's y). Moss starts at about 0, turf at about 1.
 * Grass only grows where the ground is drawn as turf, because both ask this.
 */
export function sodHold(p: Vec3, up: Float, drift: Float, grain: Grain, sample: Sampler): Float {
  const near = sample(grain.fine, p.xz.div(7)).b, wide = sample(grain.fine, p.zx.div(29)).b;
  return up.add(near.sub(0.5).mul(0.3)).add(wide.sub(0.5).mul(0.3)).add(drift.sub(0.5).mul(0.4)).sub(0.44).div(0.24)
    .sub(sodDamp(p, drift).mul(6)) as unknown as Float;
}

export const swardShare = (hold: Float): Float => smoothstep(0.75, 1.35, hold) as unknown as Float;
export const atLeast = (v: Float, low: number): Float => max(v, low) as unknown as Float;
