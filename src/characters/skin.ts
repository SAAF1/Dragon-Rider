import * as THREE from 'three/webgpu';
import {
  BRDF_Lambert, diffuseColor, dot, frontFacing, max, mix, normalMap, normalView, normalViewGeometry, normalWorldGeometry, positionWorld, saturate, select, smoothstep, texture, uv, vec2, vec3,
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

/** The build script leaves the metres that the full width of the texture covers in userData.metres. */
export function personMaterial(source: THREE.MeshStandardMaterial): THREE.Material {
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
  // Rain darkens leather as it soaks in, and leaves a film on both that shines
  const open = texture(source.aoMap ?? source.roughnessMap!).r as unknown as THREE.Node<'float'>;
  const wet = max(AIR.soaked(normalWorldGeometry.y as THREE.Node<'float'>, open), AIR.drenched(positionWorld as THREE.Node<'vec3'>));
  const inside = select(frontFacing, 1, 0.22);
  material.colorNode = texture(source.map!).rgb.mul(inside).mul(mix(1, pores.b.mul(0.16).add(0.86), skin)).mul(wet.mul(cloth).mul(0.4).oneMinus());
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
