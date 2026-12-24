import * as THREE from 'three/webgpu';
import { cameraFar, cameraNear, cameraPosition, clamp, dot, float, length, mix, output, perspectiveDepthToViewZ, positionView, positionWorld, screenUV, smoothstep, texture, vec3, vec4, viewportDepthTexture, viewportTexture } from 'three/tsl';
import { LIGHT } from '../light/surroundings';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;

/** Depth and light of all solid things, copied once per picture when the first see-through thing asks for them. */
const solid = viewportDepthTexture(), light = viewportTexture();

const clear = new THREE.DataTexture(new Uint16Array([0, 0, 60000, 1].map((n) => THREE.DataUtils.toHalfFloat(n))), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
clear.needsUpdate = true;
/** The clouds of the last picture (clouds.ts): sunlight and sky light that they send, how far away they are, and how much one sees through them. */
export const CLOUDS = texture(clear);

/** How much of a see-through thing shows through the clouds between it and the eye. It leaves no distance in the picture, so it has to ask by itself. */
const uncovered = (): Float => {
  const cloud = CLOUDS.sample(screenUV), away = length(positionView);
  return mix(cloud.w, 1, smoothstep(away.mul(0.72), away.mul(0.98), cloud.z)) as unknown as Float;
};

/** Metres from the eye's plane to the solid thing at a place on the screen. */
export const solidAway = (at: Vec2 = screenUV as Vec2): Float => perspectiveDepthToViewZ(solid.sample(at).r, cameraNear, cameraFar).negate() as unknown as Float;

/** The light that comes from the solid thing there. */
export const solidLight = (at: Vec2): Vec3 => light.sample(at).rgb as unknown as Vec3;

/** 0 where something see-through touches the solid thing behind it, 1 from so many metres in front of it: mist has no edges. */
export const softly = (metres: Float | number): Float => smoothstep(0, metres, solidAway().add(positionView.z)) as unknown as Float;

/**
 * Lay water and mist over what is behind them, and leave their cover in the picture's alpha as a number below zero. Solid things have theirs above it.
 * So picture.ts knows that a crease or a far cloud at that place lies behind the water and must not be drawn on it. Where a cloud hangs in front, they fade.
 */
export function overSolid<M extends THREE.Material>(material: M): M {
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.SrcAlphaFactor;
  material.blendDst = THREE.OneMinusSrcAlphaFactor;
  material.blendEquation = THREE.AddEquation;
  material.blendSrcAlpha = THREE.OneFactor;
  material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  material.blendEquationAlpha = THREE.ReverseSubtractEquation;
  (material as unknown as THREE.NodeMaterial).outputNode = vec4(output.rgb, output.a.mul(uncovered()));
  return material;
}

/**
 * Let something shine: its light is added to what is behind it, dimmed by the haze in between, and never by laying the haze's own colour over the
 * picture. As with overSolid(), the picture then knows how much of what it sees there is the glow, and draws no creases of the rock on it.
 */
export function shines<M extends THREE.MeshBasicNodeMaterial | THREE.SpriteNodeMaterial>(material: M, light: Vec3, dimmed = true): M {
  const all = (dimmed ? light.mul(LIGHT.mistShare(cameraPosition as unknown as Vec3, positionWorld as unknown as Vec3).oneMinus()) : light).toVar(), bright = (v: Vec3) => dot(v, vec3(0.2126, 0.7152, 0.0722));
  const glow = bright(all as unknown as Vec3), solid = solidAway().lessThan(15000);
  // Before the open sky there is nothing to keep creases off, and a cover would cut a hole into the clouds there
  const share = solid.select(clamp(glow.div(glow.add(bright(solidLight(screenUV as unknown as Vec2))).add(1e-6)), 0.002, 1), float(0.002)).toVar();
  material.colorNode = all.div(share);
  material.opacityNode = share;
  material.transparent = true;
  material.depthWrite = false;
  material.fog = false;
  overSolid(material);
  material.blendDst = THREE.OneFactor;
  return material;
}
