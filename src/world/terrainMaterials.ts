import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, clamp, color, cross, dFdx, dFdy, dot, exp2, float, floor, fract, length, log2, max, mix, normalize,
  normalLocal, normalWorldGeometry, positionLocal, positionWorld, pow, sign, smoothstep, step, texture, transformNormalToView, uv, varying, vec2, vec3, vertexColor,
} from 'three/tsl';
import heightUrl from '../../assets/processed/terrain_rock_height.bin?url';
import { CHIP, CLOSE, CLOSE_TILE } from './closeRock';
import { loadTexture } from '../rendering/ktx2';
import { LUMEN } from '../light/lumen';
import { SUN } from '../rendering/sun';
import { SWELL, washOver } from '../rendering/surge';
import { pour, washed, wetted } from '../light/wetness';
import { AIR } from '../light/worldField';
import { besidePool } from './pool';
import { inFragment, MOSS, SOIL, sodDamp, sodDrift, sodHold, swardShare, turfHue, type Sod } from './terrainSod';

export interface Grain {
  colour: THREE.Texture;
  normal: THREE.Texture;
  fine: THREE.Texture;
  turf: THREE.Texture;
}

let shared: Promise<Grain> | undefined;
let heights: Promise<Uint8Array> | undefined;

/** How far each part of the scanned cliff stands out. */
export function cliffHeights(): Promise<Uint8Array> {
  return heights ??= fetch(heightUrl).then(async (r) => new Uint8Array(await r.arrayBuffer()));
}

/** The tiling textures of the rock, loaded once for everything that uses them. */
export function grainTextures(): Promise<Grain> {
  return shared ??= loadGrain();
}

async function loadGrain(): Promise<Grain> {
  const [colour, normal, fine, turf] = await Promise.all([
    loadTexture('terrain_rock_colour'), loadTexture('terrain_rock_normal'), loadTexture('terrain_grain'), loadTexture('terrain_turf'),
  ]);
  return { colour, normal, fine, turf };
}

type Vec3 = THREE.Node<'vec3'>;

/** Tiling texture projected along the three world axes. swizzled turns each sample into a push on the normal. */
export function triplanar(map: THREE.Texture, metres: number | THREE.Node<'float'>, weight: Vec3) {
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
 * close: for the finer mesh of closeRock.ts, whose corners stand out by their rise.
 */
export function rockMaterial(baked: THREE.Texture, grain: Grain, sod: Sod, close = false, /** A hollow open to the sky, where moss glows softly and not in sparks. */ mild = false): THREE.MeshStandardNodeMaterial {
  const bake = texture(baked, uv());
  const sun = SUN.direction;
  const n = bake.xyz.mul(2).sub(1);
  const turn = varying(attribute<'vec3'>('turn', 'vec3'));
  const shape = normalize(vec3(
    n.x.mul(turn.x).add(n.z.mul(turn.y)), n.y.mul(turn.z), n.z.mul(turn.x).sub(n.x.mul(turn.y)),
  ));
  // Project along the mesh, not the baked detail: where that leans away from the real surface, the pictures would smear.
  // The smooth normal is averaged round corners, so the true one of each face has the larger say.
  // Near the camera closeRock.ts has worked out which way to lay the picture, by the surface as it stands once its blocks have been pushed out.
  const smooth = normalize(close ? varying(attribute<'vec3'>('lay', 'vec3')) as unknown as typeof normalWorldGeometry : normalWorldGeometry), face = normalize(cross(dFdx(positionWorld), dFdy(positionWorld)));
  // The skin of fine blocks near the camera is all small facets. If each chose its own way to lay the picture, rock would look like crumpled paper.
  const sharp = pow(normalize(smooth.add(face.mul(sign(dot(face, smooth))).mul(close ? 0.12 : 1.6))).abs(), vec3(close ? 7 : 5));
  const weight = sharp.div(sharp.x.add(sharp.y).add(sharp.z));

  const broad = triplanar(grain.colour, 64, weight);
  const broadNormal = triplanar(grain.normal, 64, weight);
  // Within a stone's throw the same scan comes back at its true size, block by block as closeRock.ts shapes it
  const reach = length(positionWorld.sub(cameraPosition));
  const beside = smoothstep(260, 90, reach).toVar(), touching = smoothstep(75, 22, reach).toVar();
  // An arm's length away the scans have run out of detail, and the grain takes over again
  const arm = close ? smoothstep(9, 2, reach).toVar() : float(0);
  // From far off the eye reads great blocks and the clefts between them, and the small stones melt into one tone: the same scan, five times as large
  const afar = smoothstep(140, 1100, reach).toVar();
  const massif = triplanar(grain.normal, 331, weight), cleft = smoothstep(0.03, 0.34, massif.value.a).toVar();
  const scan = triplanar(grain.colour, CLOSE_TILE, weight).value.rgb.div(vec3(0.122, 0.1143, 0.1001));
  const chunks = triplanar(grain.normal, CLOSE_TILE, weight), stands = chunks.value.a;
  // Within reach of a hand the big blocks break up into stones. Every distance has detail of its own size, and the pictures made for further off step back
  const chips = close ? triplanar(grain.normal, CLOSE_TILE / CHIP, weight) : undefined, grit = close ? triplanar(grain.colour, CLOSE_TILE / CHIP, weight).value.rgb.div(vec3(0.122, 0.1143, 0.1001)) : undefined;
  const hand = close ? smoothstep(70, 9, reach).toVar() : float(0);
  // Grain that is always a few pixels wide, however far the rock, and within a stone's throw however near: two sizes at a time, each twice the other, sliding into the next
  const away = max(log2(length(positionWorld.sub(cameraPosition)).div(38)), close ? -4 : 0).toVar(), size = exp2(floor(away)).mul(7).toVar(), slide = fract(away);
  const nearer = triplanar(grain.fine, size, weight), wider = triplanar(grain.fine, size.mul(2), weight);
  const fine = { value: mix(nearer.value, wider.value, slide), push: mix(nearer.push, wider.push, slide) };
  // Little light finds its way down a crack
  const ledges = smoothstep(0.06, 0.5, broadNormal.value.a).mul(0.68).add(0.32);
  // The underside of a ledge sees the rock below it and not the bright clouds, and its top sees the sky
  const under = smoothstep(0.02, -0.6, massif.push.y.mul(0.6).add(broadNormal.push.y).add(chunks.push.y.mul(beside).mul(0.7))).mul(float(1).sub(weight.y));
  const occlusion = bake.a.mul(mix(float(1), smoothstep(-0.12, 0.42, stands).mul(0.6).add(0.4), beside)).mul(mix(ledges, float(1), max(beside.mul(0.5), hand.mul(0.8)))).mul(chips ? mix(float(1), smoothstep(-0.05, 0.4, chips.value.a).mul(0.65).add(0.35), hand) : float(1))
    .mul(mix(float(1), cleft, afar.mul(0.55).add(0.25))).mul(under.mul(0.6).oneMinus()).toVar();
  // The scan's own picture has its cracks dark already, so the light may only take a part of them away once more. Light also bounces from side to side in there
  const reached = pow(max(occlusion, 0.02), 0.5).toVar();
  // Slow variation, hundreds of metres across, to break the repeat and vary each copy of a formation.
  const drift = sodDrift(positionWorld, grain, inFragment);
  const patch = texture(grain.turf, vec2(positionWorld.x.sub(positionWorld.y.mul(0.7)), positionWorld.z.add(positionWorld.y.mul(0.9))).div(170)).g;

  // Beds differ in tone, and rain draws long stains down the face.
  const along = positionWorld.x.add(positionWorld.z.mul(0.83));
  const band = texture(grain.fine, vec2(along.div(900), positionWorld.y.div(46).add(drift.mul(0.35)))).level(float(4.5)).b;
  const stain = texture(grain.fine, vec2(along.div(37), positionWorld.y.div(520))).level(float(3.5)).b;
  const beds = mix(vec3(0.84, 0.87, 0.92), vec3(1.26, 1.2, 1.1), smoothstep(0.38, 0.62, band));

  // Up close the scan brings its own detail, and the grain only has to roughen it
  const speckle = mix(mix(float(0.74), float(1.26), fine.value.b).mul(mix(float(0.66), float(1), smoothstep(0.24, 0.42, fine.value.b))), float(0.97), max(touching.mul(0.55).mul(arm.oneMinus()), afar.mul(0.72)));
  const warm = mix(vec3(0.94, 0.97, 1.0), vec3(1.2, 1.06, 0.9), smoothstep(0.42, 0.62, drift));
  // Photographs of rock are flat. Worn edges are pale and cracks are dark
  const crisp = broad.value.rgb.mul(clamp(pow(dot(broad.value.rgb, vec3(0.2126, 0.7152, 0.0722)).div(0.115), 0.4), 0.45, 1.5));
  const plain = mix(crisp, vec3(0.122, 0.1143, 0.1001), max(afar.mul(0.6), hand.mul(0.72))).mul(mix(float(0.62), float(1.12), cleft).mul(afar.mul(0.8)).add(afar.mul(0.8).oneMinus()));
  let stone = plain.mul(mix(vec3(1), scan, beside.mul(0.68))).mul(grit ? mix(vec3(1), grit, hand.mul(0.62)) : vec3(1)).mul(speckle).mul(warm).mul(beds).mul(mix(float(1), float(0.72), smoothstep(0.46, 0.7, stain).mul(float(1).sub(weight.y)).mul(0.85))).mul(vec3(1.3, 1.14, 0.95)).mul(mix(float(1), float(1.28), beside));
  const lichen = smoothstep(0.17, 0.26, patch).mul(smoothstep(-0.2, 0.35, shape.y.add(broadNormal.push.y.mul(0.5)))).mul(0.5);
  stone = mix(stone, color(0x55592c).mul(speckle), lichen);
  // Moss sits on every little shelf that rain reaches, far more of it on some faces than on others
  const shelf = shape.y.mul(0.95).add(massif.push.y.mul(0.55)).add(broadNormal.push.y.mul(0.55)).add(chunks.push.y.mul(beside).mul(0.6));
  const shelfMoss = smoothstep(0.3, 0.62, shelf.add(drift.sub(0.52).mul(1.1)).add(fine.value.b.sub(0.5).mul(0.3)));

  // Wet at the waterline and wherever a waterfall passes.
  const sprayed = vertexColor().g.mul(smoothstep(0.2, 0.6, stain.add(0.12)));
  // Rain still runs down some of the dark stains
  // Hollows that never dry: moss closes over the ground and climbs the walls, and grass hardly gets a hold
  const hollow = vertexColor().b.toVar();
  const seeping = smoothstep(0.56, 0.76, stain).mul(float(1).sub(weight.y)).mul(0.34);
  // Waves climb it, white at first, and run back in threads
  const wave = washOver(positionWorld as Vec3, normalWorldGeometry as unknown as Vec3, grain.fine);
  const damp = max(max(sodDamp(positionWorld, drift).mul(0.42), max(max(washed(SWELL, drift), wave.wet), besidePool(positionWorld as Vec3))), max(sprayed.mul(1.15), max(seeping, hollow.mul(smoothstep(0.38, 0.62, stain)).mul(0.62))));

  // Level ground: moss creeps over the rock first, then soil gathers, then turf closes over it. Whatever stands
  // higher in its own texture breaks through first, which leaves ragged edges.
  const range = length(positionWorld.sub(cameraPosition));
  const hold = sodHold(positionWorld, shape.y as unknown as THREE.Node<'float'>, drift, grain, inFragment).sub(sprayed.mul(2))
    // How steep it is, by the surface that runs on smoothly. Asked of each flat face by itself, all that grows would end in a line at the face's edge
    .sub(float(0.66).sub(close ? smooth.y : mix(smooth.y, face.mul(sign(dot(face, smooth))).y, 0.3)).max(0).mul(3.5));
  const mossy = triplanar(sod.moss, 3.1, weight).value;
  const sward = texture(sod.sward, positionWorld.xz.div(2.7));
  // From above it would run in streaks down the sides of the blocks that stand out near the camera
  const soil = close ? triplanar(sod.soil, 2.3, weight).value : texture(sod.soil, positionWorld.zx.div(2.3));
  const breaks = (share: THREE.Node<'float'>, height: THREE.Node<'float'>) => smoothstep(0.38, 0.62, share.mul(1.3).sub(0.15).add(height.sub(0.5).mul(0.55)));
  // Moss does not end in a line: it lies thickest in the cracks and on ledges, and thins out through single tufts
  const tufts = fine.value.b.sub(0.5).mul(0.7).add(smoothstep(0.42, 0.08, stands).mul(beside).mul(0.3));
  const mossed = (share: THREE.Node<'float'>, height: THREE.Node<'float'>) => smoothstep(0.34, 0.74, share.mul(1.25).sub(0.12).add(height.sub(0.5).mul(0.95)).add(tufts.mul(smoothstep(0.02, 0.2, share))));
  const level = smoothstep(0.7, 0.92, smooth.y);
  const climbing = hollow.mul(smoothstep(-0.2, 0.5, shelf.add(drift.sub(0.5).mul(1.6)).add(fine.value.b.sub(0.5).mul(0.6)).add(level.mul(0.45)))).toVar();
  const mossShare = max(max(mossed(smoothstep(-0.25, 0.55, hold.add(speckle.sub(1).mul(-0.5))), mossy.a), mossed(shelfMoss.mul(0.8), mossy.a.mul(1.1)).mul(0.9)), mossed(climbing, mossy.a.mul(1.1)));
  const soilShare = breaks(smoothstep(0.35, 0.8, hold).mul(hollow.mul(0.62).oneMinus()), soil.a);
  const turfShare = breaks(swardShare(hold).mul(hollow.mul(0.85).oneMinus()), sward.a);
  // Up close the ground between the blades is thatch and shadow. Further off it stands for the blades themselves.
  const canopy = smoothstep(5, 70, range);
  // Tussocks and hollows, seen from the air: the same scan, five times as large.
  const tussock = texture(sod.sward, positionWorld.zx.div(14));
  const lawn = texture(grain.turf, positionWorld.xz.div(61)).g.mul(4.6).add(0.45).mul(mix(float(1), tussock.a.mul(1.1).add(0.45), canopy.mul(0.8).add(0.2)));
  const hue = turfHue(positionWorld, grain, inFragment);
  const turf = hue.mul(pow(sward.rgb.mul(2), vec3(1.5))).mul(lawn).mul(mix(vec3(0.82, 0.74, 0.7), vec3(1), canopy));
  const cushion = MOSS.mul(mix(vec3(1), vec3(1.3, 1.5, 0.95), hollow)).mul(mossy.rgb.mul(2)).mul(mossy.a.mul(0.9).add(0.55)).mul(drift.mul(0.8).add(0.6));
  // As pale as weathered basalt with lichen on it really is, and as pale as light/surroundings.ts takes it to be
  stone = stone.mul(1.4);
  let ground = mix(stone, cushion, mossShare.mul(0.92));
  ground = mix(ground, SOIL.mul(soil.rgb.mul(2)), soilShare);
  ground = mix(ground, turf, turfShare);
  const cover = max(max(mossShare, soilShare), turfShare);

  const material = new THREE.MeshPhysicalNodeMaterial({ metalness: 0 });
  // Grottos are dark, with light only from the moss inside.
  const grotto = vertexColor().r;
  const dry = ground.mul(mix(float(0.88), float(1), occlusion)).mul(float(1).sub(grotto.mul(mild ? 0.35 : 0.8)));
  material.aoNode = reached;
  const relief = texture(sod.normal, positionWorld.xz.div(2.7)), softRelief = texture(sod.normal, positionWorld.xz.div(3.1));
  const lying = (t: THREE.Node<'vec2'>) => vec3(t.x.mul(2).sub(1), 0, float(1).sub(t.y.mul(2)));
  const push = massif.push.mul(afar.mul(0.7).add(0.42)).add(broadNormal.push.mul(mix(mix(float(0.85), float(0.45), max(beside, afar)), float(0.16), hand))).add(chunks.push.add(chips ? chips.push.mul(hand).mul(0.9) : vec3(0)).mul(beside).mul(1.1)).add(fine.push.mul(mix(float(0.66), float(0.3), max(touching.mul(arm.oneMinus()), afar)))).mul(mix(float(1), float(0.3), cover))
    .add(lying(texture(sod.normal, positionWorld.zx.div(14)).yx).mul(vec3(-1, 0, -1)).mul(turfShare).mul(canopy.mul(1.2).add(0.3)))
    .add(lying(softRelief.zw).mul(mossShare).mul(float(1).sub(turfShare)).mul(0.8)).add(lying(relief.xy).mul(turfShare).mul(1.7));
  // The bake is too coarse to be seen from close by, and stretched in places. By then the scans have taken over
  const bumpy = normalize(mix(shape, smooth, beside.mul(0.6).add(hand.mul(0.3))).add(push));
  // The shadow map is coarse and only covers the area round the camera. Where the rock itself faces away from the
  // sun, or lies deep in a cleft, take out the sunward part of the fine normal, or stray chips sparkle in the shade.
  const facing = smoothstep(-0.12, 0.22, dot(normalize(normalWorldGeometry), sun)).mul(smoothstep(0.12, 0.42, occlusion));
  material.normalNode = transformNormalToView(normalize(bumpy.sub(sun.mul(max(dot(bumpy, sun), 0)).mul(float(1).sub(facing)))));
  const rough = clamp(mix(broadNormal.value.b.add(0.12), float(0.95), cover), 0.3, 1);
  const wet = max(damp, AIR.soaked(shape.y as THREE.Node<'float'>, occlusion.mul(0.6).add(0.3) as THREE.Node<'float'>)).mul(grotto.oneMinus());
  pour(material, wetted({
    colour: dry, rough, normal: bumpy, smooth: normalize(shape.add(broadNormal.push.mul(0.7)).add(fine.push.mul(0.2))), porous: mix(float(1), float(0.45), cover),
  }, wet.mul(mix(float(1), float(0.55), cover)) as THREE.Node<'float'>), { sun, facing: facing as THREE.Node<'float'> });
  // Moss, soil and grass are too rough to mirror a low sun, however flat it falls on them. Neither does level ground in a hollow that
  // never dries: the water has soaked in, and only the stones and walls shine
  material.specularIntensityNode = mix(float(1), float(0.12), cover);
  material.clearcoatNode = (material.clearcoatNode as unknown as THREE.Node<'float'>).mul(cover.mul(0.9).oneMinus()).mul(hollow.mul(level).mul(0.8).oneMinus());
  material.colorNode = mix(material.colorNode as unknown as Vec3, vec3(0.72, 0.78, 0.77).mul(wave.web.mul(0.75).add(0.42)), wave.white);
  material.roughnessNode = mix(material.roughnessNode as unknown as THREE.Node<'float'>, float(0.85), wave.white);
  if (close) {
    // It grows out of the coarse rock as the camera comes near, and lies just under its skin before that
    const grown = smoothstep(CLOSE.reach, CLOSE.reach.mul(0.62), length(positionLocal.sub(cameraPosition)));
    material.positionNode = positionLocal.add(normalLocal.mul(attribute<'float'>('rise', 'float').add(0.03).mul(grown).sub(grown.oneMinus().mul(0.35))));
  }
  // Lumen-Moss grows where light/lumen.ts has it, and in every deep hollow. It needs the shade: under ledges, on leaning walls, in the dark at their foot. In
  // the cracks between stones it runs in thin broken veins, and where moss lies thick the tips of its cushions burn. A wall that glowed all over
  // would show the outline of the hollow's mouth, and look like a lit window
  const deep = smoothstep(0.6, 1, grotto).mul(smoothstep(0.5, 0.12, bake.a));
  const shade = max(smoothstep(0.35, -0.25, shape.y), smoothstep(0.85, 0.4, bake.a));
  const thick = LUMEN.field(positionWorld as Vec3).toVar(), grows = max(deep, thick.mul(shade)).toVar();
  const clumps = smoothstep(0.5, 0.74, texture(grain.fine, vec2(positionWorld.x.add(positionWorld.z), positionWorld.y.mul(1.3)).div(5.5)).level(float(2.5)).b);
  // The cracks between stones within reach, not between blocks: a block-wide one would light a whole wall
  const joints = mix(smoothstep(0.5, 0.1, broadNormal.value.a), smoothstep(0.5, 0.1, stands), beside);
  const seams = chips ? mix(joints, smoothstep(0.42, 0.14, chips.value.a), hand) : joints;
  const vein = seams.mul(clumps).mul(grows).toVar();
  const tips = pow(mossy.a, 2.6).mul(3.4).add(0.08);
  const sideways = step(smooth.x.abs(), smooth.z.abs()), across = vec2(mix(positionWorld.z, positionWorld.x, sideways), positionWorld.y.add(mix(positionWorld.x, positionWorld.z, sideways).mul(0.6)));
  // Its colonies: ragged patches of cushions on damp walls and floors, a hand to a metre wide, brightest in the middle
  const colony = smoothstep(0.48, 0.92, texture(grain.fine, across.div(7.3)).level(float(1.5)).b.mul(0.7).add(clumps.mul(0.12)).add(mossy.a.mul(0.22)));
  const cushions = colony.mul(tips.mul(0.62).add(0.05)).mul(thick).mul(shade.mul(0.85).add(0.15)).mul(turfShare.mul(0.7).oneMinus());
  // In the sun it is pale moss like any other
  material.emissiveNode = LUMEN.colour.mul(facing.mul(smoothstep(-0.1, 0.12, dot(smooth, sun))).mul(0.94).oneMinus()).mul(smoothstep(0.12, 0.7, vein).mul(tips.mul(0.22).add(afar.mul(0.22))).mul(thick.mul(2.5).add(1)).add(stone.mul(vein).mul(0.5)).add(cushions.mul(0.72)));
  return material;
}
