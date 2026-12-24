import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, dot, float, length, max, mix, mx_cell_noise_float, normalLocal, normalWorld, normalize, positionGeometry, positionLocal, positionWorld, pow,
  smoothstep, texture, uv, varying, vec3,
} from 'three/tsl';
import { fireOn } from '../light/fires';
import { LIGHT } from '../light/surroundings';
import { AIR } from '../light/worldField';
import { SUN } from '../rendering/sun';
import { FoliageMaterial } from './foliageMaterial';

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

export interface Coat {
  /** Length of the hair in metres. */
  long: number;
  /** Which way it lies, seen from the resting animal: it looks along +z, and y is up. */
  lie: readonly [number, number, number];
  /** Colour that the painted hide is multiplied by at the tips. The roots are much darker. */
  tint: readonly [number, number, number];
  /** The blue channel of the hide's roughness picture says how long the hair is at each place, from none to all of it, and where the green one is
   * nearly black lie the eyes. The hide itself then shows between the hair and is tinted with it. Without this the hair is equally long everywhere. */
  mapped?: boolean;
}

/** How many skins lie over each other close by. */
const SKINS = 7;

/** The same body over and over, each a little further out. */
function skins(from: THREE.BufferGeometry, count: number): THREE.BufferGeometry {
  const corners = from.attributes.position!.count, geometry = new THREE.BufferGeometry();
  for (const [name, source] of Object.entries(from.attributes)) {
    const { itemSize, normalized } = source, all = source.array, Kind = all.constructor as new (n: number) => THREE.TypedArray;
    const plain = new Kind(corners * itemSize), out = new Kind(corners * itemSize * count);
    const interleaved = source as THREE.InterleavedBufferAttribute;
    for (let i = 0; i < corners; i++) for (let c = 0; c < itemSize; c++) plain[i * itemSize + c] = interleaved.isInterleavedBufferAttribute ? interleaved.data.array[i * interleaved.data.stride + interleaved.offset + c]! : all[i * itemSize + c]!;
    for (let k = 0; k < count; k++) out.set(plain, k * plain.length);
    geometry.setAttribute(name, new THREE.BufferAttribute(out, itemSize, normalized));
  }
  const out = new Float32Array(corners * count), index = new Uint32Array(from.index!.count * count);
  for (let k = 0; k < count; k++) {
    out.fill((k + 1) / count, k * corners, (k + 1) * corners);
    for (let i = 0; i < from.index!.count; i++) index[k * from.index!.count + i] = from.index!.array[i]! + k * corners;
  }
  geometry.setAttribute('skin', new THREE.BufferAttribute(out, 1));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

function furMaterial(hide: THREE.MeshStandardMaterial, coat: Coat): THREE.Material {
  const material = new FoliageMaterial({ side: THREE.FrontSide, metalness: 0 });
  const out = varying(attribute<'float'>('skin', 'float')) as Float;
  // Hair stands up from the skin and bends over along the body, more towards its tip, and a gust parts it
  const along = vec3(...coat.lie), flat = normalize(along.sub(normalLocal.mul(dot(along, normalLocal))).add(1e-4));
  const height = attribute<'float'>('skin', 'float');
  const ruffled = AIR.gust(positionWorld.xz as THREE.Node<'vec2'>).mul(0.4);
  material.positionNode = positionLocal.add(normalLocal.mul(height.mul(coat.long).mul(0.62))).add(flat.mul(height.mul(height)).mul(coat.long).mul(ruffled.oneMinus()));

  // Every hair keeps its place on the skin through all the layers. Far off, hairs would be finer than a pixel, so there they are drawn as tufts
  const grown = coat.mapped ? texture(hide.roughnessMap!, uv()).b : float(1);
  const range = length(positionWorld.sub(cameraPosition)), root = varying(positionGeometry);
  const thick = max(range.mul(0.0011), 0.0032).div(0.0032).log2().floor().exp2().mul(0.0032).toVar();
  const strand = mx_cell_noise_float(root.div(thick)), tuft = mx_cell_noise_float(root.div(thick.mul(4.3)));
  const reach = strand.mul(0.62).add(tuft.mul(0.38)).mul(grown);
  material.opacityNode = smoothstep(out.mul(1.05).sub(0.12), out.mul(1.05).add(0.1), reach);

  // The hide was sculpted with every tuft as a crack in stone. Read blurred, only its markings are left
  const marks = texture(hide.map!, uv()).level(float(coat.mapped ? 0.8 : 3.2)).rgb;
  const shade = (coat.mapped ? mix(float(0.92), float(1.42), out) : mix(float(0.34), float(1.22), out)).mul(strand.mul(0.35).add(0.82));
  const colour = mix(vec3(dot(marks, vec3(0.2126, 0.7152, 0.0722))), marks, coat.mapped ? 0.8 : 1.1).mul(vec3(...coat.tint)).mul(shade).toVar();
  material.colorNode = colour;
  material.roughnessNode = float(0.72);
  // Thin tips let the light behind them through: the bright rim of an animal against the sun
  const view = normalize(positionWorld.sub(cameraPosition)), aslant = float(1).sub(dot(normalWorld, view).abs());
  const through = pow(max(dot(view, SUN.direction), 0), 3).mul(pow(aslant, 2)).mul(out).mul(0.5);
  const around = LIGHT.fill(positionWorld, normalWorld.negate() as Vec3).mul(pow(aslant, 2)).mul(out).mul(0.12);
  material.emissiveNode = colour.mul((SUN.colour as unknown as Vec3).mul(through).mul(LIGHT.sunShare(positionWorld)).add(around));
  return material;
}

/** The hide where it shows: as light as the hair on it, and with eyes that throw light back to whoever looks into them. */
function bare(hide: THREE.MeshStandardMaterial, coat: Coat): void {
  hide.metalness = 0; // that channel holds the length of the hair
  hide.color.setRGB(...coat.tint);
  const eye = smoothstep(0.36, 0.2, texture(hide.roughnessMap!, uv()).g), iris = texture(hide.map!, uv()).rgb;
  const seen = pow(max(dot(normalWorld, normalize(cameraPosition.sub(positionWorld))), 0), 2);
  // The renderer builds its own material out of this one and takes the node along
  const lit = LIGHT.fill(positionWorld, normalWorld as Vec3).add(fireOn(positionWorld as Vec3, normalWorld as Vec3));
  Object.assign(hide, { emissiveNode: iris.mul(vec3(1.05, 1.15, 0.6)).mul(lit).mul(seen.mul(1.2).add(0.15)).mul(eye).mul(smoothstep(0.03, 0.1, iris.g.sub(iris.b))) });
}

/**
 * Let hair grow on an animal. from: the level of detail whose shape it follows, a simple one, because the hair hides it. Returns what to add beside each finer
 * level: it moves with the same bones.
 */
export function fur(from: THREE.SkinnedMesh, coat: Coat, layers = SKINS): THREE.SkinnedMesh {
  const mesh = new THREE.SkinnedMesh(skins(from.geometry, layers), furMaterial(from.material as THREE.MeshStandardMaterial, coat));
  if (coat.mapped) bare(from.material as THREE.MeshStandardMaterial, coat);
  mesh.name = `${from.name}_fur`;
  mesh.bind(from.skeleton, from.bindMatrix);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return mesh;
}
