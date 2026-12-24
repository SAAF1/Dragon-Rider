import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, clamp, color, dot, exp2, float, floor, fract, length, log2, max, mix, normalize, normalWorldGeometry, positionWorld, pow, smoothstep, texture, transformNormalToView, uv, varying, vec2, vec3, vertexColor,
} from 'three/tsl';
import { swatch } from '../rendering/looks';
import { loadTexture } from '../rendering/ktx2';
import { SUN } from '../rendering/sun';

export interface Grain {
  colour: THREE.Texture;
  normal: THREE.Texture;
  fine: THREE.Texture;
  turf: THREE.Texture;
}

export async function grainTextures(): Promise<Grain> {
  const [colour, normal, fine, turf] = await Promise.all([
    loadTexture('terrain_rock_colour'), loadTexture('terrain_rock_normal'), loadTexture('terrain_grain'), loadTexture('terrain_turf'),
  ]);
  return { colour, normal, fine, turf };
}

type Vec3 = THREE.Node<'vec3'>;

/** Tiling texture projected along the three world axes. swizzled turns each sample into a push on the normal. */
function triplanar(map: THREE.Texture, metres: number | THREE.Node<'float'>, weight: Vec3) {
  const p = positionWorld.div(metres);
  // The size may jump from pixel to pixel, so the blur has to come from the ground itself
  const dx = positionWorld.dFdx().div(metres), dy = positionWorld.dFdy().div(metres);
  const read = (at: THREE.Node<'vec2'>, a: THREE.Node<'vec2'>, b: THREE.Node<'vec2'>) => (typeof metres === 'number' ? texture(map, at) : texture(map, at).grad(a, b));
  const x = read(vec2(p.z, p.y.negate()), vec2(dx.z, dx.y.negate()), vec2(dy.z, dy.y.negate()));
  const y = read(p.xz, dx.xz, dy.xz);
  const z = read(vec2(p.x, p.y.negate()), vec2(dx.x, dx.y.negate()), vec2(dy.x, dy.y.negate()));
  const lean = (t: typeof x) => t.xy.mul(2).sub(1);
  const [lx, ly, lz] = [lean(x), lean(y), lean(z)];
  return {
    value: x.mul(weight.x).add(y.mul(weight.y)).add(z.mul(weight.z)),
    push: vec3(0, lx.y, lx.x).mul(weight.x).add(vec3(ly.x, 0, ly.y.negate()).mul(weight.y)).add(vec3(lz.x, lz.y, 0).mul(weight.z)),
  };
}

/**
 * Basalt with turf on level ground. The bake gives each formation its shape down to about a metre, and tiling
 * scans take over below that, so a 500 m cliff stays sharp up close. baked: RGB normal in model space, A occlusion.
 */
export function rockMaterial(baked: THREE.Texture, grain: Grain): THREE.MeshStandardNodeMaterial {
  const bake = texture(baked, uv());
  const sun = SUN.direction;
  const occlusion = bake.a;
  const n = bake.xyz.mul(2).sub(1);
  const turn = varying(attribute<'vec3'>('turn', 'vec3'));
  const shape = normalize(vec3(
    n.x.mul(turn.x).add(n.z.mul(turn.y)), n.y.mul(turn.z), n.z.mul(turn.x).sub(n.x.mul(turn.y)),
  ));
  const sharp = pow(shape.abs(), vec3(4));
  const weight = sharp.div(sharp.x.add(sharp.y).add(sharp.z));

  const broad = triplanar(grain.colour, 64, weight);
  const broadNormal = triplanar(grain.normal, 64, weight);
  // Grain that is always a few pixels wide, however far the rock: two sizes at a time, each twice the other, sliding into the next
  const away = max(log2(length(positionWorld.sub(cameraPosition)).div(38)), 0).toVar(), size = exp2(floor(away)).mul(7).toVar(), slide = fract(away);
  const nearer = triplanar(grain.fine, size, weight), wider = triplanar(grain.fine, size.mul(2), weight);
  const fine = { value: mix(nearer.value, wider.value, slide), push: mix(nearer.push, wider.push, slide) };
  // Slow variation, hundreds of metres across, to break the repeat and vary each copy of a formation.
  const drift = texture(grain.fine, vec2(positionWorld.x.add(positionWorld.z.mul(0.8)), positionWorld.y.mul(1.4)).div(310)).b;
  const patch = texture(grain.turf, vec2(positionWorld.x.sub(positionWorld.z.mul(0.7)), positionWorld.y).div(170)).g;

  // Beds differ in tone, and rain draws long stains down the face.
  const along = positionWorld.x.add(positionWorld.z.mul(0.83));
  const band = texture(grain.fine, vec2(along.div(900), positionWorld.y.div(46).add(drift.mul(0.35)))).b;
  const stain = texture(grain.fine, vec2(along.div(37), positionWorld.y.div(520))).b;
  const beds = mix(vec3(0.74, 0.77, 0.82), vec3(1.42, 1.31, 1.16), smoothstep(0.38, 0.62, band));

  const speckle = mix(float(0.42), float(1.6), fine.value.b).mul(mix(float(0.45), float(1), smoothstep(0.24, 0.42, fine.value.b)));
  const warm = mix(vec3(0.94, 0.97, 1.0), vec3(1.2, 1.06, 0.9), smoothstep(0.42, 0.62, drift));
  let stone = broad.value.rgb.mul(speckle).mul(warm).mul(beds).mul(mix(float(1), float(0.3), smoothstep(0.46, 0.7, stain).mul(0.85))).mul(vec3(1.26, 1.12, 0.93));
  const lichen = smoothstep(0.17, 0.26, patch).mul(smoothstep(-0.2, 0.35, shape.y.add(broadNormal.push.y.mul(0.5)))).mul(0.5);
  stone = mix(stone, color(0x55592c).mul(speckle), lichen);

  const height = positionWorld.y.sub(drift.mul(16)).add(4);
  // Wet at the waterline and wherever a waterfall passes.
  const sprayed = vertexColor().g.mul(smoothstep(0.2, 0.6, stain.add(0.12)));
  // Rain still runs down some of the dark stains
  const seeping = smoothstep(0.58, 0.78, stain).mul(0.45);
  const damp = max(max(float(1).sub(smoothstep(2, 34, height)), sprayed.mul(0.85)), seeping);
  const turfFar = texture(grain.turf, positionWorld.xz.div(61)).rgb;
  const turfNear = texture(grain.turf, positionWorld.zx.div(11)).rgb;
  const turf = turfFar.mul(mix(vec3(1), turfNear.mul(6), 0.45)).mul(vec3(0.66, 0.64, 0.55));
  const cover = smoothstep(0.42, 0.62, shape.y.add(fine.value.b.sub(0.5).mul(0.35)).add(drift.sub(0.5).mul(0.7)))
    .mul(float(1).sub(damp));

  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  // Grottos are dark, with light only from the moss inside.
  const grotto = vertexColor().r;
  const dry = mix(stone, turf, cover).mul(mix(float(0.42), float(1), occlusion)).mul(float(1).sub(grotto.mul(0.8)));
  material.colorNode = dry.mul(mix(float(1), float(0.34), damp));
  material.roughnessNode = clamp(mix(broadNormal.value.b.add(0.12), float(0.95), cover).sub(damp.mul(0.5)), 0.28, 1);
  material.aoNode = occlusion;
  const push = broadNormal.push.mul(0.85).add(fine.push.mul(0.85)).mul(mix(float(1), float(0.3), cover));
  const bumpy = normalize(shape.add(push));
  // The shadow map is coarse and only covers the area round the camera. Where the rock itself faces away from the
  // sun, or lies deep in a cleft, take out the sunward part of the fine normal, or stray chips sparkle in the shade.
  const facing = smoothstep(-0.12, 0.22, dot(normalize(normalWorldGeometry), sun)).mul(smoothstep(0.12, 0.42, occlusion));
  material.normalNode = transformNormalToView(normalize(bumpy.sub(sun.mul(max(dot(bumpy, sun), 0)).mul(float(1).sub(facing)))));
  material.emissiveNode = color(swatch('biolum_turquoise')).mul(pow(grotto, 2)).mul(smoothstep(0.5, 0.8, fine.value.b).mul(0.7).add(0.2));
  return material;
}
