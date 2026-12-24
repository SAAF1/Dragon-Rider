import * as THREE from 'three/webgpu';
import {
  abs, atan, cameraPosition, clamp, cross, dFdx, dFdy, dot, exp, float, length, max, min, mix, mx_noise_float, normalize, normalMap, normalWorld, normalWorldGeometry, positionGeometry, positionLocal, positionView, positionWorld,
  pow, select, sign, sin, smoothstep, texture, uniform, vec2, vec3,
} from 'three/tsl';
import { fireOn } from '../light/fires';
import { LIGHT } from '../light/surroundings';
import { AIR } from '../light/worldField';
import { SUN } from '../rendering/sun';

/** What a dragon is covered in: horny scales, and wing skin that light shines through. */

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** Scales. The data map holds how open each point is (red) and its roughness (green). */
/** embers: molten cracks between the scales, as hot as its value says. */
export function hideMaterial(source: THREE.MeshStandardMaterial, embers?: { value: number }): THREE.Material {
  for (const map of [source.map, source.normalMap, source.roughnessMap]) map!.anisotropy = 8;
  const data = texture(source.roughnessMap!), open = data.r as unknown as Float;
  const material = new THREE.MeshPhysicalNodeMaterial({ metalness: 0 });
  const wet = AIR.soaked(normalWorldGeometry.y as Float, open).toVar();
  // Dust and dead skin gather between scales; their crowns are worn and paler. Water darkens the lot
  const worn = smoothstep(0.55, 0.95, open).toVar();
  const horn = texture(source.map!).rgb, grey = dot(horn, vec3(0.2126, 0.7152, 0.0722));
  // Charcoal: the colours that it seems to have are those of the light
  material.colorNode = mix(vec3(grey).mul(vec3(1.05, 1, 0.94)), horn, 0.45).mul(mix(float(0.5), float(1.75), worn)).mul(wet.mul(0.35).oneMinus());
  material.normalNode = normalMap(texture(source.normalMap!), vec2(source.normalScale.x, source.normalScale.y));
  material.roughnessNode = clamp(data.g.mul(mix(float(1.2), float(0.74), worn)).mul(wet.mul(0.5).oneMinus()), 0.12, 1);
  // Little of the sky finds its way down between the scales
  material.aoNode = mix(float(0.1), float(1), smoothstep(0.15, 0.9, open));
  // Horn has a smooth face of its own over the grain, and rain lies on it as a film
  material.clearcoatNode = worn.mul(0.42).add(wet.mul(0.5));
  material.clearcoatRoughnessNode = mix(float(0.42), float(0.13), wet);
  material.clearcoatNormalNode = normalMap(texture(source.normalMap!), vec2(source.normalScale.x * 0.6, source.normalScale.y * 0.6));
  if (embers) {
    // Old wounds that never closed: long cracks over chest, neck and shoulders, bright in the middle and red at the rim
    const at = positionGeometry, hot = uniform(0).onRenderUpdate(() => embers.value);
    const bend = mx_noise_float(at.mul(vec3(2.1, 2.3, 1.5))).mul(0.6), wander = mx_noise_float(at.mul(vec3(3.9, 3.4, 2.1)).add(bend)), fork = mx_noise_float(at.mul(vec3(8.3, 7.4, 5.2)).add(bend).add(17));
    const scar = max(smoothstep(0.05, 0.004, abs(wander)), smoothstep(0.035, 0, abs(fork)).mul(smoothstep(0.2, -0.05, wander)).mul(0.7));
    const where = smoothstep(-0.7, 0.35, at.z).mul(smoothstep(-0.35, 0.3, mx_noise_float(at.mul(1.4).add(5)))), between = smoothstep(0.85, 0.3, open);
    const heat = scar.mul(where).mul(between.mul(0.55).add(0.45)).toVar();
    material.emissiveNode = mix(vec3(1, 0.09, 0.01), vec3(1, 0.5, 0.12), smoothstep(0.45, 1, heat)).mul(heat.pow(1.4)).mul(hot).mul(2.6) as unknown as Vec3;
    material.colorNode = (material.colorNode as Vec3).mul(heat.mul(0.6).oneMinus());
  }
  return material;
}

/** What the wing skin feels: seconds, airspeed as a share of 30 m/s, and how far the left and right wing are folded, 0 to 1. */
export interface WingAir { time: number; speed: number; foldLeft: number; foldRight: number }
/** Kept in userData.rest of each wing mesh: what turns its packed positions into metres in the rest pose, and where the left wrist is there. */
export interface WingRest { scale: THREE.Vector3; offset: THREE.Vector3; wrist: THREE.Vector3 }
const ofMesh = (what: keyof WingRest) => uniform(new THREE.Vector3()).onObjectUpdate(({ object }) => (object!.userData.rest as WingRest)[what]) as unknown as Vec3;

/** Light shines through thin wing skin. Blue holds the skin's thickness and red its veins: see dragon_skin.py. */
export function membraneMaterial(source: THREE.MeshStandardMaterial, storm: { value: number }, air: WingAir, embers = false): THREE.Material {
  for (const map of [source.map, source.normalMap, source.roughnessMap]) map!.anisotropy = 8;
  const material = new THREE.MeshStandardNodeMaterial({ map: source.map, metalness: 0 });
  const data = texture(source.roughnessMap!), vein = data.r as unknown as Float;
  const wet = AIR.soaked(normalWorldGeometry.y as Float, float(0.8)).toVar();
  material.roughnessNode = data.g.mul(wet.mul(0.55).oneMinus());

  // Skin hangs in soft folds that run out from the wrist like the pleats of a fan. The more the wing closes, the deeper they get
  const thin = texture(source.roughnessMap!).bias(float(1.5)).b.oneMinus().pow(1.9).toVar();
  const rest = positionGeometry.mul(ofMesh('scale')).add(ofMesh('offset')).toVarying() as Vec3;
  const wrist = ofMesh('wrist');
  const out = vec2(abs(rest.x).sub(wrist.x), rest.z.sub(wrist.z)).toVar(), far = length(out).toVar();
  const turnOf = atan(out.y, out.x) as unknown as Float;
  const closed = select(rest.x.greaterThan(0), uniform(0).onRenderUpdate(() => air.foldLeft), uniform(0).onRenderUpdate(() => air.foldRight)).toVar();
  const pleat = sin(turnOf.mul(21).add(mx_noise_float(rest.mul(1.3)).mul(2.6))).add(sin(turnOf.mul(47).add(far.mul(1.1)).add(mx_noise_float(rest.mul(2.1)).mul(3))).mul(0.32)).toVar();
  const slack = thin.mul(smoothstep(0.25, 0.9, far)).toVar();
  const height = pleat.mul(slack).mul(far).mul(mix(float(0.0065), float(0.034), closed)).toVar();
  const smoothSkin = normalMap(texture(source.normalMap!), vec2(source.normalScale.x, source.normalScale.y)) as unknown as Vec3;
  const [alongX, alongY] = [dFdx(positionView), dFdy(positionView)];
  const [rx, ry] = [cross(alongY, smoothSkin), cross(smoothSkin, alongX)];
  const area = dot(alongX, rx).toVar();
  material.normalNode = normalize(smoothSkin.mul(abs(area)).sub(rx.mul(dFdx(height)).add(ry.mul(dFdy(height))).mul(sign(area))));
  const valley = clamp(pleat.mul(-0.5).add(0.5), 0, 1).mul(slack).mul(mix(float(0.12), float(0.6), closed)).toVar();
  material.aoNode = valley.mul(0.8).oneMinus();

  const toCamera = normalize(cameraPosition.sub(positionWorld));
  const behind = max(dot(normalWorld, SUN.direction).negate(), 0);
  const towardsSun = pow(max(dot(toCamera.negate(), SUN.direction), 0), 4);
  // Skin passes light on mostly the way it was going, and thick or folded skin passes little
  // It is nowhere equally thick: old, tough patches lie beside new skin, and it grows stout towards the arm. Seen aslant, light has further to go through it
  const place = rest.div(6), patches = mx_noise_float(place.mul(vec3(1.1, 1.1, 1.7))).add(mx_noise_float(place.mul(vec3(3.7, 3.7, 4.6))).mul(0.5)) as Float;
  const depth = thin.oneMinus().mul(1.15).add(clamp(patches.mul(1.05).add(0.6), 0.12, 1.7)).add(vein.mul(0.9)).add(valley.mul(1.6)).div(max(abs(dot(normalWorldGeometry, toCamera)), 0.38).add(0.12)).toVar();
  const through = behind.mul(0.55).add(towardsSun.mul(behind.add(0.15)).mul(0.9)).mul(LIGHT.sunShare(positionWorld));
  // Light that has been through the skin comes out redder, and the more so the darker the skin. Blood in the veins lets only deep red past
  const dye = mix(texture(source.map!).rgb, texture(source.map!).bias(float(3)).rgb, 0.6);
  const skin = min(dye.pow(vec3(0.8, 0.95, 1.1)).mul(vec3(1.5, 1.7, 1.5)), 1).mul(exp(depth.mul(vec3(-0.75, -1.7, -2.6)))).toVar();
  // Sky, cloud and fire on the far side shine through as well, softly
  const away = normalWorld.negate() as Vec3;
  const soft = LIGHT.fill(positionWorld, away).add(fireOn(positionWorld, away)).mul(0.3);
  const charged = uniform(0).onRenderUpdate(() => storm.value).toVar();
  const storms = (embers ? vec3(1, 0.2, 0.03) : vec3(0.13, 0.42, 0.9)).mul(smoothstep(0.25, 0.9, vein)).mul(charged).mul(4)
    // Brim-full, the skin between the veins glows as well
    .add(embers ? vec3(0) : vec3(0.025, 0.1, 0.3).mul(thin.mul(0.8).add(0.2)).mul(smoothstep(1.1, 2.6, charged)));
  material.emissiveNode = skin.mul(thin).mul(embers ? float(1) : mix(float(1), float(0.3), smoothstep(0.7, 1.7, charged))).mul((SUN.colour as unknown as Vec3).mul(through).add(soft)).add(storms);

  if (embers) {
    // Torn by three hundred years of storms: holes, and a ragged hem
    const holes = mx_noise_float(place.mul(vec3(1.25, 1, 1.6)).add(3)), hem = mx_noise_float(place.mul(vec3(3.2, 1, 3.6)));
    material.opacityNode = smoothstep(-0.02, 0.02, float(0.47).sub(holes.add(hem.mul(0.22)).mul(smoothstep(1.4, 3.4, place.x.abs()))));
    material.alphaTest = 0.5;
  }
  // The skin trembles in the wind, more towards the tips. Everything at one place moves alike, so the wing's two sides never part.
  // The arm and the claw on the wrist, which are partly of the other material, stay still
  const time = uniform(0).onRenderUpdate(() => air.time), speed = uniform(0).onRenderUpdate(() => air.speed);
  const at = positionGeometry.mul(ofMesh('scale')).add(ofMesh('offset')) as Vec3;
  const wave = sin(at.x.mul(4.2).add(at.z.mul(3)).add(time.mul(17))).add(sin(at.z.mul(8).sub(at.x.mul(2)).add(time.mul(29))).mul(0.5));
  material.positionNode = positionLocal.add(vec3(0, wave.mul(smoothstep(0.5, 2.6, length(vec2(at.x.abs().sub(wrist.x), at.z.sub(wrist.z))))).mul(smoothstep(0.6, 2.2, at.x.abs())).mul(speed).mul(0.016), 0));
  return material;
}
