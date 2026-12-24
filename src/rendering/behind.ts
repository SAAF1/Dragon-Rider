import * as THREE from 'three/webgpu';
import { cameraFar, cameraNear, cameraPosition, clamp, dot, perspectiveDepthToViewZ, positionView, positionWorld, screenUV, smoothstep, vec3, viewportDepthTexture, viewportTexture } from 'three/tsl';
import { LIGHT } from '../light/surroundings';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;

/** Depth and light of all solid things, copied once per picture when the first see-through thing asks for them. */
const solid = viewportDepthTexture(), light = viewportTexture();

/** Metres from the eye's plane to the solid thing at a place on the screen. */
export const solidAway = (at: Vec2 = screenUV as Vec2): Float => perspectiveDepthToViewZ(solid.sample(at).r, cameraNear, cameraFar).negate() as unknown as Float;

/** The light that comes from the solid thing there. */
export const solidLight = (at: Vec2): Vec3 => light.sample(at).rgb as unknown as Vec3;

/** 0 where something see-through touches the solid thing behind it, 1 from so many metres in front of it: mist has no edges. */
export const softly = (metres: Float | number): Float => smoothstep(0, metres, solidAway().add(positionView.z)) as unknown as Float;

/**
 * Lay water and mist over what is behind them, and leave their cover in the picture's alpha as a number below zero. Solid things have theirs above it.
 * So picture.ts knows that a crease or a far cloud at that place lies behind the water and must not be drawn on it.
 */
export function overSolid<M extends THREE.Material>(material: M): M {
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.SrcAlphaFactor;
  material.blendDst = THREE.OneMinusSrcAlphaFactor;
  material.blendEquation = THREE.AddEquation;
  material.blendSrcAlpha = THREE.OneFactor;
  material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  material.blendEquationAlpha = THREE.ReverseSubtractEquation;
  return material;
}

/**
 * Let something shine: its light is added to what is behind it, dimmed by the haze in between, and never by laying the haze's own colour over the
 * picture. As with overSolid(), the picture then knows how much of what it sees there is the glow, and draws no creases of the rock on it.
 */
export function shines<M extends THREE.MeshBasicNodeMaterial | THREE.SpriteNodeMaterial>(material: M, light: Vec3, dimmed = true): M {
  const all = (dimmed ? light.mul(LIGHT.mistShare(cameraPosition as unknown as Vec3, positionWorld as unknown as Vec3).oneMinus()) : light).toVar(), bright = (v: Vec3) => dot(v, vec3(0.2126, 0.7152, 0.0722));
  const glow = bright(all as unknown as Vec3), share = clamp(glow.div(glow.add(bright(solidLight(screenUV as unknown as Vec2))).add(1e-6)), 0.002, 1).toVar();
  material.colorNode = all.div(share);
  material.opacityNode = share;
  material.transparent = true;
  material.depthWrite = false;
  material.fog = false;
  overSolid(material);
  material.blendDst = THREE.OneFactor;
  return material;
}
