import * as THREE from 'three/webgpu';
import {
  Fn, abs, atan, cameraPosition, clamp, cross, dFdx, dFdy, dot, exp, float, length, max, min, mix, mx_noise_float, normalize, normalLocal, normalMap, normalView, normalWorld, normalWorldGeometry, positionGeometry, positionLocal, positionView, positionWorld,
  pow, select, sign, sin, smoothstep, texture, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { fireOn } from '../light/fires';
import { LIGHT } from '../light/surroundings';
import { AIR } from '../light/worldField';
import { SUN } from '../rendering/sun';

/** What a dragon is covered in: horny scales, and wing skin that light shines through. */

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** Scales. The data map holds how open each point is (red) and its roughness (green). */
export function hideMaterial(source: THREE.MeshStandardMaterial): THREE.Material {
  for (const map of [source.map, source.normalMap, source.roughnessMap]) map!.anisotropy = 8;
  const data = texture(source.roughnessMap!), horn = texture(source.map!).rgb, grey = dot(horn, vec3(0.2126, 0.7152, 0.0722)).toVar();
  const open = data.r.toVar() as unknown as Float;
  const material = new THREE.MeshPhysicalNodeMaterial({ metalness: 0 });
  material.userData.hero = true;
  material.userData.board = 1.8; // charcoal takes nearly twice the light of cloth to read as well
  const wet = max(AIR.soaked(normalWorldGeometry.y as Float, open), AIR.drenched(positionWorld as Vec3)).toVar();
  // Dust and dead skin gather between scales; their crowns are worn and paler. Water darkens the lot
  const worn = smoothstep(0.55, 0.95, open).toVar();
  // Charcoal with a breath of indigo. The crowns are only a little paler: in bare sun anything more turns to silver
  material.colorNode = mix(vec3(grey).mul(vec3(0.96, 0.99, 1.07)), horn, 0.45).mul(mix(float(0.66), float(1.22), worn)).mul(wet.mul(0.35).oneMinus());
  material.normalNode = normalMap(texture(source.normalMap!), vec2(source.normalScale.x, source.normalScale.y));
  material.roughnessNode = clamp(data.g.mul(mix(float(1.2), float(0.86), worn)).mul(wet.mul(0.5).oneMinus()), 0.12, 1);
  // Little of the sky finds its way down between the scales
  material.aoNode = mix(float(0.32), float(1), smoothstep(0.1, 0.75, open));
  // Horn has a smooth face of its own over the grain, and rain lies on it as a film
  material.clearcoatNode = worn.mul(0.22).add(wet.mul(0.5));
  material.clearcoatRoughnessNode = mix(float(0.42), float(0.13), wet);
  material.clearcoatNormalNode = normalMap(texture(source.normalMap!), vec2(source.normalScale.x * 0.6, source.normalScale.y * 0.6));
  return material;
}

/** What the wing skin feels: seconds, airspeed as a share of 30 m/s, and how far the left and right wing are folded, 0 to 1. */
export interface WingAir { time: number; speed: number; foldLeft: number; foldRight: number }
/** Kept in userData.rest of each wing mesh: what turns its packed positions into metres in the rest pose, and where the left wrist is there. */
export interface WingRest { scale: THREE.Vector3; offset: THREE.Vector3; wrist: THREE.Vector3 }
const ofMesh = (what: keyof WingRest) => uniform(new THREE.Vector3()).onObjectUpdate(({ object }) => (object!.userData.rest as WingRest)[what]) as unknown as Vec3;

/** Light shines through thin wing skin. Blue holds the skin's thickness and red its veins: see dragon_skin.py. */
export function membraneMaterial(source: THREE.MeshStandardMaterial, storm: { value: number }, air: WingAir): THREE.Material {
  for (const map of [source.map, source.normalMap, source.roughnessMap]) map!.anisotropy = 8;
  const material = new THREE.MeshStandardNodeMaterial({ map: source.map, metalness: 0 });
  material.userData.hero = true;
  material.userData.edge = 0.2; // seen at a flat angle a whole wing is edge, and would look like plastic
  const data = texture(source.roughnessMap!), vein = data.r as unknown as Float;
  const wet = max(AIR.soaked(normalWorldGeometry.y as Float, float(0.8)), AIR.drenched(positionWorld as Vec3).mul(0.8)).toVar();
  material.roughnessNode = data.g.mul(wet.mul(0.55).oneMinus());
  // The arm and the fingers are hide over bone, as dark as the body's. Alpha stays: torn wings keep their holes in it
  const bony = mix(float(1), float(0.5), smoothstep(0.5, 0.9, data.b));
  material.colorNode = texture(source.map!).mul(vec4(bony, bony, bony, 1));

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
  const pleated = normalize(smoothSkin.mul(abs(area)).sub(rx.mul(dFdx(height)).add(ry.mul(dFdy(height))).mul(sign(area))));
  // Both kinds of relief are worked out triangle by triangle. In the creases of a folded wing the triangles lie every way, and each would be lit like a scrap of
  // its own: there the skin's smooth normal counts, and where a triangle strays far from it, it counts alone
  const straying = abs(area).div(max(length(cross(alongX, alongY)), 1e-12)), even = smoothstep(0.55, 0.95, straying).mul(closed.mul(0.85).oneMinus());
  material.normalNode = normalize(mix(normalView, pleated, even));
  // The shadow is cast by a coarser wing, whose folds are not quite where these are. A folded wing does not feel its own, only that of the body and of the other wing
  const lifted = SUN.direction.mul(closed.mul(0.16)) as unknown as Vec3;
  material.receivedShadowPositionNode = positionWorld.add(lifted);
  material.receivedShadowNode = Fn(([shadow]: [THREE.Node]) => (shadow as unknown as Vec3).mul(mix(float(1), smoothstep(0.02, 0.3, dot(normalWorldGeometry, SUN.direction)), closed))) as unknown as () => THREE.Node;
  const valley = clamp(pleat.mul(-0.5).add(0.5), 0, 1).mul(slack).mul(mix(float(0.12), float(0.6), closed)).toVar();
  material.aoNode = valley.mul(0.8).oneMinus();

  const toCamera = normalize(cameraPosition.sub(positionWorld));
  const behind = max(dot(normalWorld, SUN.direction).negate(), 0);
  const towardsSun = pow(max(dot(toCamera.negate(), SUN.direction), 0), 4);
  // Skin passes light on mostly the way it was going, and thick or folded skin passes little
  // It is nowhere equally thick, but it changes softly and over metres: sharp or strong patches look like camouflage, or like holes, with a low sun behind them. It grows stout towards the arm. Seen aslant, light has further to go through it
  const place = rest.div(6), patches = mx_noise_float(place.mul(vec3(1.1, 1.1, 1.7))).add(mx_noise_float(place.mul(vec3(3.7, 3.7, 4.6))).mul(0.2)) as Float;
  const depth = thin.oneMinus().mul(1.15).add(clamp(patches.mul(0.5).add(0.6), 0.12, 1.7)).add(vein.mul(0.9)).add(valley.mul(1.6)).div(max(abs(dot(normalWorldGeometry, toCamera)), 0.38).add(0.12)).toVar();
  const through = behind.mul(0.55).add(towardsSun.mul(behind.add(0.15)).mul(0.9)).mul(LIGHT.sunShare(positionWorld));
  // Light that has been through the skin comes out redder, and the more so the darker the skin. Blood in the veins lets only deep red past
  // Light scatters on its way through, so the fibres of the skin blur, and only the veins stay sharp
  const dye = mix(texture(source.map!).rgb, texture(source.map!).bias(float(4)).rgb, 0.88);
  const skin = min(dye.pow(vec3(0.8, 0.95, 1.1)).mul(vec3(1.5, 1.7, 1.5)), 1).mul(exp(depth.mul(vec3(-0.75, -1.7, -2.6)))).toVar();
  // Sky, cloud and fire on the far side shine through as well, softly
  const away = normalWorld.negate() as Vec3;
  const all = LIGHT.fill(positionWorld, away).add(fireOn(positionWorld, away)).mul(0.3);
  // Most of it goes on the way it came, so a wing before a bright cloud glows, and before a dark cliff it does not. Thin skin lets a third of the red pass
  const ahead = LIGHT.mirror(positionWorld, toCamera.negate() as Vec3, float(0.5)).mul(2);
  const soft = all.add(ahead);
  // Lightning runs along the veins, out from the shoulder, in pulses that never repeat
  const charge = uniform(0).onRenderUpdate(() => storm.value), beatOf = uniform(0).onRenderUpdate(() => air.time);
  const run = mx_noise_float(vec3(positionGeometry.x.abs().mul(0.75).sub(beatOf.mul(3.1)), positionGeometry.z.mul(0.9), beatOf.mul(0.9))).mul(0.5).add(0.5);
  const storms = mix(vec3(0.05, 0.3, 1), vec3(0.55, 0.85, 1), run.mul(run).mul(charge).clamp(0, 1)).mul(smoothstep(0.25, 0.9, vein)).mul(run.mul(run).mul(2.1).add(0.35)).mul(charge).mul(4).add(vec3(0.02, 0.1, 0.32).mul(thin).mul(max(charge.sub(1), 0)).mul(run.add(0.4)));
  material.emissiveNode = skin.mul(thin).mul((SUN.colour as unknown as Vec3).mul(through).add(soft)).add(storms);

  // The skin trembles in the wind, more towards the tips. Everything at one place moves alike, so the wing's two sides never part.
  // The arm and the claw on the wrist, which are partly of the other material, stay still
  const time = uniform(0).onRenderUpdate(() => air.time), speed = uniform(0).onRenderUpdate(() => air.speed);
  const at = positionGeometry.mul(ofMesh('scale')).add(ofMesh('offset')) as Vec3;
  const wave = sin(at.x.mul(4.2).add(at.z.mul(3)).add(time.mul(17))).add(sin(at.z.mul(8).sub(at.x.mul(2)).add(time.mul(29))).mul(0.5));
  // Folded, the two sides of the skin would cut through each other in the creases, and one would show in scraps on the other: they move a finger's breadth apart
  const shut = select(at.x.greaterThan(0), uniform(0).onRenderUpdate(() => air.foldLeft), uniform(0).onRenderUpdate(() => air.foldRight));
  const apart = normalLocal.mul(shut).mul(smoothstep(0.6, 1.2, at.x.abs())).mul(0.014).div(ofMesh('scale')); // moved in the mesh's packed units
  material.positionNode = positionLocal.add(apart).add(vec3(0, wave.mul(smoothstep(0.5, 2.6, length(vec2(at.x.abs().sub(wrist.x), at.z.sub(wrist.z))))).mul(smoothstep(0.6, 2.2, at.x.abs())).mul(speed).mul(0.016), 0));
  return material;
}
