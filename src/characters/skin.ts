import * as THREE from 'three/webgpu';
import {
  abs, BRDF_Lambert, cross, dFdx, dFdy, diffuseColor, dot, exp, float, frontFacing, max, mix, normalize, normalMap, normalView, normalViewGeometry, normalWorldGeometry, positionView, positionWorld, saturate, select, sign, sin, smoothstep, texture, uv, vec2, vec3,
} from 'three/tsl';
import { LIGHT } from '../light/surroundings';
import { AIR } from '../light/worldField';
import { SUN } from '../rendering/sun';

/**
 * The look of people: skin that light sinks into, and leather with a grain finer than the baked textures can hold.
 *
 * The build script stores where the skin is in the transparency of the colour texture: 0.5 is none, 1 is skin.
 */

/** Metres of leather that one tile of grain covers. */
const GRAIN_TILE = 0.045;
/** The same for skin. Its texture is packed about twice as densely on the face as the average that metres describes. */
const PORE_TILE = 0.06;
/** How far past the edge of the light each colour still glows: red travels furthest through skin. */
const BLEED = vec3(0.3, 0.13, 0.08);

type Lit = Parameters<THREE.PhysicalLightingModel['direct']>[0];

class SkinLight extends THREE.PhysicalLightingModel {
  constructor(private readonly skin: THREE.Node<'float'>) {
    super();
  }

  override direct(input: Lit, builder: THREE.NodeBuilder): void {
    super.direct(input, builder);
    const { lightDirection, lightColor, reflectedLight } = input as unknown as {
      lightDirection: THREE.Node<'vec3'>; lightColor: THREE.Node<'vec3'>; reflectedLight: { directDiffuse: THREE.Node<'vec3'> & { addAssign(n: THREE.Node): void } };
    };
    // Pores only show in the reflection. The light that went through the skin comes from all around, so it follows the smooth shape
    const plain = saturate(normalView.dot(lightDirection)) as unknown as THREE.Node<'float'>;
    const soft = mix(vec3(normalViewGeometry.dot(lightDirection)), vec3(normalView.dot(lightDirection)), vec3(0.25, 0.55, 0.7));
    const wrapped: THREE.Node<'vec3'> = saturate(soft.add(BLEED).div(BLEED.add(1)) as unknown as THREE.Node<'vec3'>);
    // Squaring keeps the total light about the same as without scattering
    const extra = wrapped.mul(wrapped.mul(0.35).add(0.65)).sub(plain).mul(this.skin);
    reflectedLight.directDiffuse.addAssign(extra.mul(lightColor).mul(BRDF_Lambert({ diffuseColor: diffuseColor.rgb }) as unknown as THREE.Node<'vec3'>));
  }
}

class PersonMaterial extends THREE.MeshStandardNodeMaterial {
  skin?: THREE.Node<'float'>;
  override setupLightingModel(): THREE.PhysicalLightingModel {
    return new SkinLight(this.skin!);
  }
}

/** A tiling normal map of small cells with creases between them; blue holds the height. dimple 0 gives leather, 1 the pores of skin. */
function cellTexture(size: number, cells: number, dimple: number, relief: number): THREE.DataTexture {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const points = Array.from({ length: cells * cells }, () => [random(), random(), random()] as const);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x / size) * cells, py = (y / size) * cells;
      let first = 9, second = 9, own = 0;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const cx = Math.floor(px) + i, cy = Math.floor(py) + j;
          const [ox, oy, h] = points[((cy + cells) % cells) * cells + ((cx + cells) % cells)]!;
          const d = Math.hypot(cx + ox - px, cy + oy - py);
          if (d < first) [second, first, own] = [first, d, h];
          else if (d < second) second = d;
        }
      }
      const pebble = Math.min((second - first) * 2.2, 1) * (0.75 + 0.25 * own);
      const pore = (1 - (0.35 + 0.65 * own) * Math.exp(-((first / 0.24) ** 2))) * (0.82 + 0.18 * Math.min((second - first) * 4, 1));
      height[y * size + x] = pebble + (pore - pebble) * dimple;
    }
  }
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)]!;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = 127.5 - relief * (at(x + 1, y) - at(x - 1, y));
      data[i + 1] = 127.5 - relief * (at(x, y + 1) - at(x, y - 1));
      data[i + 2] = at(x, y) * 255;
      data[i + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(data, size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}

let grain: { leather: THREE.DataTexture; pores: THREE.DataTexture } | undefined;

/** How deep the lines of a face are cut now, 0 to 1: across the forehead, between the brows, at the corners of the eyes and beside the mouth. */
export type Creases = THREE.UniformNode<'vec4', THREE.Vector4>;

/**
 * Wrinkles that come and go with a face, as the height of the skin in millimetres. They are drawn on the chart that faces.py lays over every
 * face: eyes at 0.25 and 0.75 across, and mouth, nose, eyes, brows and hair at 0.2, 0.4, 0.6, 0.72 and 1 from below.
 */
function creases(chart: THREE.Node<'vec2'>, deep: Creases): THREE.Node<'float'> {
  const x = chart.x.sub(0.5), y = chart.y, side = abs(x), near = (v: THREE.Node<'float'>, wide: number) => exp(v.div(wide).pow(2).negate());
  // No line runs quite straight or at the same depth
  const waver = sin(x.mul(31)).mul(0.006).add(sin(x.mul(13).add(1.3)).mul(0.009)), uneven = sin(x.mul(23).add(y.mul(41))).mul(0.3).add(0.75);
  const line = (at: number, wide: number) => near(y.sub(at).add(waver).sub(side.mul(side).mul(-0.16)) as THREE.Node<'float'>, wide);
  const forehead = line(0.80, 0.0075).add(line(0.855, 0.008).mul(0.85)).add(line(0.91, 0.0075).mul(0.6)).mul(smoothstep(0.31, 0.17, side)).mul(uneven);
  const between = near(side.sub(0.045).sub(y.sub(0.74).mul(0.10)) as THREE.Node<'float'>, 0.0075).mul(smoothstep(0.665, 0.71, y)).mul(smoothstep(0.82, 0.755, y)).add(near(y.sub(0.655) as THREE.Node<'float'>, 0.008).mul(smoothstep(0.05, 0.02, side)).mul(0.6));
  // Fans that start at the outer corner of each eye
  const out = side.sub(0.375), up = y.sub(0.595), turn = up.div(max(out, 0.012)), fan = (at: number) => near(turn.sub(at) as THREE.Node<'float'>, 0.11);
  const eyes = fan(0.55).add(fan(0.05)).add(fan(-0.5).mul(0.8)).mul(smoothstep(0.004, 0.02, out)).mul(smoothstep(0.075, 0.035, out)).mul(smoothstep(0.09, 0.05, abs(up)));
  // From the wing of the nose past the corner of the mouth
  const fold = near(side.sub(mix(float(0.265), float(0.115), smoothstep(0.17, 0.43, y))) as THREE.Node<'float'>, 0.011).mul(smoothstep(0.15, 0.24, y)).mul(smoothstep(0.445, 0.40, y));
  return forehead.mul(deep.x).mul(0.42).add(between.mul(deep.y).mul(0.6)).add(eyes.mul(deep.z).mul(0.32)).add(fold.mul(deep.w).mul(0.7)).negate() as unknown as THREE.Node<'float'>;
}

/** The build script leaves the metres that the full width of the texture covers in userData.metres. */
export function personMaterial(source: THREE.MeshStandardMaterial, deep?: Creases): THREE.Material {
  const material = new PersonMaterial({
    map: source.map, roughnessMap: source.roughnessMap, metalnessMap: source.metalnessMap, aoMap: source.aoMap, roughness: 1, metalness: 1,
    side: THREE.DoubleSide, // the sculpts have open collars and lacing, through which the inside shows
  });
  material.name = source.name;
  material.userData.hero = true;
  const skin = saturate(texture(source.map!).a.mul(2).sub(1)) as unknown as THREE.Node<'float'>;
  material.skin = skin;
  grain ??= { leather: cellTexture(256, 30, 0, 60), pores: cellTexture(256, 34, 1, 60) };
  for (const map of [source.map, source.normalMap, source.roughnessMap]) map!.anisotropy = 8;
  const metres = (source.userData.metres as number | undefined) ?? 2;
  const relief = texture(source.normalMap!).xyz.mul(2).sub(1);
  const pebbles = texture(grain.leather, uv().mul(metres / GRAIN_TILE));
  const pores = texture(grain.pores, uv().mul(metres / PORE_TILE));
  const smoothness = texture(source.roughnessMap!).g;
  const cloth = skin.oneMinus().mul(smoothstep(0.2, 0.38, smoothness)); // no grain on glass and eyes
  const bent = relief.xy.add(pebbles.xy.mul(2).sub(1).mul(cloth).mul(0.55)).add(pores.xy.mul(2).sub(1).mul(skin).mul(0.42));
  material.normalNode = normalMap(vec3(bent, relief.z).normalize().mul(0.5).add(0.5), vec2(1, 1));
  // The slope of the wrinkles, from how their height changes from pixel to pixel
  const height = deep ? creases(uv(1), deep).mul(skin).toVar() : undefined;
  if (height) {
    const [across, down] = [dFdx(positionView), dFdy(positionView)], n = material.normalNode as THREE.Node<'vec3'>;
    const [r1, r2] = [cross(down, n), cross(n, across)], area = dot(across, r1), metre = height.mul(0.001);
    material.normalNode = normalize(n.mul(abs(area).max(1e-12)).sub(sign(area).mul(r1.mul(dFdx(metre)).add(r2.mul(dFdy(metre))))));
  }
  // Rain darkens leather as it soaks in, and leaves a film on both that shines
  const open = texture(source.aoMap ?? source.roughnessMap!).r as unknown as THREE.Node<'float'>;
  const wet = max(AIR.soaked(normalWorldGeometry.y as THREE.Node<'float'>, open), AIR.drenched(positionWorld as THREE.Node<'vec3'>));
  const inside = select(frontFacing, 1, 0.22);
  material.colorNode = texture(source.map!).rgb.mul(inside).mul(mix(1, pores.b.mul(0.16).add(0.86), skin)).mul(wet.mul(cloth).mul(0.4).oneMinus()).mul(height ? height.mul(vec3(0.55, 0.8, 0.85)).add(1) : 1); // little light reaches the bottom of a crease
  // Creases between the pebbles hold dirt and do not shine
  const dry = saturate(smoothness.add(pebbles.b.oneMinus().mul(0.14).mul(cloth)).add(pores.b.oneMinus().mul(0.3).mul(skin)));
  // What is metal on cloth says how thin the skin is: the low sun shines red through ears and the wings of the nose
  const third = texture(source.metalnessMap!).b as unknown as THREE.Node<'float'>;
  material.metalnessNode = third.mul(skin.oneMinus());
  const behind = saturate(dot(normalWorldGeometry, SUN.direction).negate().mul(0.8).add(0.15));
  material.emissiveNode = SUN.colour.mul(LIGHT.sunShare(positionWorld)).mul(third.mul(skin).mul(behind)).mul(texture(source.map!).rgb).mul(vec3(0.42, 0.075, 0.035));
  material.roughnessNode = select(frontFacing, dry.mul(wet.mul(mix(0.5, 0.38, skin)).oneMinus()), 1);
  return material;
}
