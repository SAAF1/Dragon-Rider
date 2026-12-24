import * as THREE from 'three/webgpu';
import {
  BRDF_Lambert, diffuseColor, frontFacing, mix, normalMap, normalView, normalViewGeometry, saturate, select, smoothstep, texture, uv, vec2, vec3,
} from 'three/tsl';

/**
 * The look of people: skin that light sinks into, and leather with a grain finer than the baked textures can hold.
 *
 * The build script stores where the skin is in the transparency of the colour texture: 0.5 is none, 1 is skin.
 */

/** Metres of leather that one tile of grain covers. */
const GRAIN_TILE = 0.045;
/** How far past the edge of the light each colour still glows: red travels furthest through skin. */
const BLEED = vec3(0.42, 0.15, 0.08);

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

/** Small pebbles with creases between them, as a tiling normal map. */
function grainTexture(size = 256, pebbles = 30): THREE.DataTexture {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const points = Array.from({ length: pebbles * pebbles }, () => [random(), random(), random()] as const);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x / size) * pebbles, py = (y / size) * pebbles;
      let first = 9, second = 9, tall = 0;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const cx = Math.floor(px) + i, cy = Math.floor(py) + j;
          const [ox, oy, h] = points[((cy + pebbles) % pebbles) * pebbles + ((cx + pebbles) % pebbles)]!;
          const d = Math.hypot(cx + ox - px, cy + oy - py);
          if (d < first) [second, first, tall] = [first, d, h];
          else if (d < second) second = d;
        }
      }
      height[y * size + x] = Math.min((second - first) * 2.2, 1) * (0.75 + 0.25 * tall);
    }
  }
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)]!;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = 127.5 - 60 * (at(x + 1, y) - at(x - 1, y));
      data[i + 1] = 127.5 - 60 * (at(x, y + 1) - at(x, y - 1));
      data[i + 2] = at(x, y) * 255;
      data[i + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(data, size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

let grain: THREE.DataTexture | undefined;

/** The build script leaves the metres that the full width of the texture covers in userData.metres. */
export function personMaterial(source: THREE.MeshStandardMaterial): THREE.Material {
  const material = new PersonMaterial({
    map: source.map, roughnessMap: source.roughnessMap, metalnessMap: source.metalnessMap, aoMap: source.aoMap, roughness: 1, metalness: 1,
    side: THREE.DoubleSide, // the sculpts have open collars and lacing, through which the inside shows
  });
  material.name = source.name;
  const skin = saturate(texture(source.map!).a.mul(2).sub(1)) as unknown as THREE.Node<'float'>;
  material.skin = skin;
  grain ??= grainTexture();
  const tiles = ((source.userData.metres as number | undefined) ?? 2) / GRAIN_TILE;
  const relief = texture(source.normalMap!).xyz.mul(2).sub(1);
  const pebbles = texture(grain, uv().mul(tiles));
  const smoothness = texture(source.roughnessMap!).g;
  const cloth = skin.oneMinus().mul(smoothstep(0.2, 0.38, smoothness)); // no grain on glass and eyes
  const bent = relief.xy.add(pebbles.xy.mul(2).sub(1).mul(cloth).mul(0.55));
  material.normalNode = normalMap(vec3(bent, relief.z).normalize().mul(0.5).add(0.5), vec2(1, 1));
  material.colorNode = texture(source.map!).rgb.mul(select(frontFacing, 1, 0.22));
  // Creases between the pebbles hold dirt and do not shine
  material.roughnessNode = saturate(smoothness.add(pebbles.b.oneMinus().mul(0.14).mul(cloth)));
  return material;
}
