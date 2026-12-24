import * as THREE from 'three/webgpu';
import { abs, cameraPosition, clamp, dot, exp, float, floor, fract, length, max, min, mix, normalize, positionView, positionWorld, pow, reflect, screenUV, sin, smoothstep, sqrt, texture, transformNormalToView, vec2, vec3 } from 'three/tsl';
import { LIGHT } from '../light/surroundings';
import { AIR } from '../light/worldField';
import { overSolid, solidAway, solidLight } from '../rendering/behind';
import { vapour } from '../rendering/froth';
import { rippleTexture, SLOPE_RANGE } from '../rendering/ripples';
import { solidMirror } from '../rendering/sea';
import { SUN } from '../rendering/sun';
import { airyWater } from './brook';
import { GLADE_MATRIX, gladeSun, POOL } from './glade';
import type { WorldPart } from './index';

type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Vec4 = THREE.Node<'vec4'>;
type Float = THREE.Node<'float'>;

const LEVEL = GLADE_MATRIX.elements[13]! + POOL.level;
const MIDDLE = new THREE.Vector3(POOL.x, 0, POOL.z).applyMatrix4(GLADE_MATRIX);
/** Where the threads of the fall strike, in metres from its foot, and how quickly each beats. */
const STRIKES = [[-0.42, 0.1, 8.1, 10.5], [0.12, -0.08, 6.7, 12.7], [0.5, 0.14, 9.3, 9.1], [-0.1, 0.24, 11.9, 13.9]] as const;

/** How wet the pool keeps the stones round it: dripping at the water, damp a step away, and by the fall as high as the spray flies. */
export function besidePool(p: Vec3): Float {
  const out = length(p.xz.sub(vec2(MIDDLE.x, MIDDLE.z))), up = p.y.sub(LEVEL), foot = length(p.xz.sub(vec2(POOL.foot.x, POOL.foot.z)));
  const ragged = sin(p.x.mul(5.3).add(sin(p.z.mul(4.1)).mul(1.4))).mul(sin(p.z.mul(6.1).add(p.y.mul(3)))).mul(0.07);
  const rim = smoothstep(ragged.add(0.34), ragged.add(0.06), up).mul(smoothstep(POOL.rx * 1.7, POOL.rx * 1.25, out));
  const sprayed = smoothstep(2.3, 0.9, foot.add(ragged.mul(3))).mul(smoothstep(2.4, 0.5, up)).mul(0.85);
  return max(rim, sprayed).mul(smoothstep(-3, -1.5, up)) as Float;
}

/** Still water that a small fall drops into: the bed shows through where it is shallow, rock and sky lie on it, and rings and froth run out from the foot of the fall. */
export async function buildPool(): Promise<WorldPart> {
  const foot = vec2(POOL.foot.x, POOL.foot.z), ripples = rippleTexture(256), wander = vapour(), time = AIR.time;
  const material = overSolid(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false }));
  const p = positionWorld as Vec3, view = normalize(p.sub(cameraPosition)).toVar() as Vec3;
  const away = p.xz.sub(foot).toVar(), from = length(away).toVar(), out = away.div(max(from, 0.05)).toVar();
  const near = smoothstep(14, 3, length(p.sub(cameraPosition))).toVar();

  // Every thread of the fall sends out rings of its own. They cross, and none is as strong all the way round
  let slope: Vec2 = vec2(0, 0);
  for (const [x, z, tight, quick] of STRIKES) {
    const to = away.sub(vec2(x, z)), far = max(length(to), 0.04).toVar();
    const uneven = texture(wander, to.div(far).mul(0.11).add(vec2(x, time.mul(0.045)))).x;
    slope = slope.add(to.div(far).mul(sin(far.mul(tight).sub(time.mul(quick)))).mul(exp(far.mul(-0.85))).mul(uneven.mul(uneven)).mul(0.3)) as Vec2;
  }
  const read = (metres: number, x: number, z: number) => texture(ripples, p.xz.div(metres).add(vec2(time.mul(x), time.mul(z)))).xy.sub(0.5).mul(SLOPE_RANGE * 2) as unknown as Vec2;
  const gust = AIR.gust(p.xz as Vec2).mul(0.7).add(0.3);
  slope = slope.add(read(3.1, 0.03, 0.012).mul(0.07)).add(read(0.9, -0.05, 0.04).mul(0.075).mul(gust)).add(read(0.31, 0.21, -0.13).mul(0.05).mul(gust).mul(near))
    .add(read(0.55, 0.35, 0.4).mul(exp(from.mul(-1.5))).mul(0.75)).toVar() as unknown as Vec2;
  const n = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar() as unknown as Vec3;

  // What lies under the water, bent by its surface. Things that stand out of it are not under it
  const flat = positionView.z.negate(), own = length(p.sub(cameraPosition));
  const lean = transformNormalToView(vec3(slope.x.negate(), 0, slope.y.negate())).xy.mul(vec2(1, -1)).mul(float(0.3).div(own.add(0.7))).mul(smoothstep(0, 0.35, solidAway().sub(flat)));
  const bent = (screenUV as Vec2).add(lean) as Vec2, where = solidAway(bent).greaterThan(flat).select(bent, screenUV) as unknown as Vec2;
  const path = max(solidAway(where).div(flat).sub(1), 0).mul(own).toVar(), deep = path.mul(view.y.negate()).toVar();
  const sun = (SUN.colour as unknown as Vec3).mul(gladeSun(p)).mul(max(SUN.direction.y, 0.08)).toVar(), sky = LIGHT.fill(p, vec3(0, 1, 0) as unknown as Vec3).toVar();
  const clear = exp(vec3(0.62, 0.2, 0.25).mul(path.add(deep)).negate()).toVar();
  // The surface gathers light into a moving net on the bed
  const bed = p.xz.add(view.xz.mul(path)).toVar();
  const web = (metres: number, x: number, z: number) => { const v = texture(wander, bed.div(metres).add(vec2(time.mul(x), time.mul(z)))).x; return pow(abs(v.sub(0.5)).mul(5).min(1).oneMinus(), 3); };
  const net = min(web(1.9, 0.021, 0.013), web(2.3, -0.017, 0.019)).mul(1.9).mul(smoothstep(0.03, 0.3, deep)).toVar();
  const milky = exp(from.mul(-1.15)).toVar();
  const body = mix(vec3(0.007, 0.034, 0.032), vec3(0.07, 0.15, 0.145), milky).mul(sun.add(sky)).mul(0.5);
  const under = solidLight(where).mul(net.mul(0.75).add(0.92)).mul(clear).mul(milky.mul(0.7).oneMinus()).add(body.mul(vec3(1).sub(clear.mul(milky.mul(0.7).oneMinus()))));

  // Rock, moss and fall-side ferns lie on it as they stand on the screen, and the sky where nothing stands
  const facing = max(dot(n, view.negate()), 0.02), fresnel = pow(facing.oneMinus(), 5).mul(0.98).add(0.02);
  const thrown = reflect(view, n), way = normalize(vec3(thrown.x, max(thrown.y, 0.02), thrown.z)) as Vec3;
  const seen = solidMirror(p, way).toVar() as unknown as Vec4;
  const mirror = mix(LIGHT.mirror(p, way, float(0.08)), seen.rgb, clamp(seen.w, 0, 1));
  const glint = pow(max(dot(thrown, SUN.direction), 0), 520).mul(7).mul(SUN.colour as unknown as Vec3).mul(gladeSun(p)).mul(clamp(seen.w, 0, 1).oneMinus());

  // Froth boils up where the water strikes and is carried outwards, torn anew all the while. Lines of old bubbles turn slowly on the rest
  const carried = (offset: number) => {
    const turn = time.div(2.6).add(offset), since = fract(turn).toVar(), at = away.sub(out.mul(since.sub(0.5).mul(0.85))).add(floor(turn).mul(3.7));
    return texture(ripples, at.div(1.25)).a.mul(0.6).add(texture(ripples, at.yx.div(0.43)).a.mul(0.52)).mul(since.mul(2).sub(1).abs().oneMinus());
  };
  const lace = carried(0).add(carried(0.5)).toVar(), torn = texture(wander, p.xz.div(2.7).add(time.mul(0.018))).x.toVar();
  const swirl = texture(wander, p.xz.div(5.5).add(vec2(torn.mul(0.12), time.mul(0.006)))).x;
  const lines = smoothstep(0.045, 0, abs(swirl.sub(0.5))).mul(smoothstep(0.4, 0.75, torn)).mul(0.5);
  const much = clamp(exp(from.mul(from).mul(torn.mul(-1.6).add(-0.5))).mul(0.98).add(exp(from.mul(-1.05)).mul(torn).mul(0.45)).add(lines).add(smoothstep(0.09, 0.02, deep).mul(torn).mul(0.5)), 0, 0.98);
  const foam = smoothstep(float(1.02).sub(much), float(1.7).sub(much), lace).mul(smoothstep(0.02, 0.2, much)).mul(lace.mul(0.5).add(0.6)).clamp(0, 0.92);
  material.colorNode = mix(mix(under, mirror, fresnel).add(glint), airyWater(0.25).mul(1.15), foam);
  material.opacityNode = smoothstep(0, 0.03, sqrt(deep.mul(0.03)));

  const mesh = new THREE.Mesh(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2), material);
  mesh.scale.set(POOL.rx * 1.35, 1, POOL.rz * 1.35);
  mesh.position.set(POOL.x, POOL.level, POOL.z).applyMatrix4(GLADE_MATRIX);
  mesh.rotation.setFromRotationMatrix(GLADE_MATRIX);
  mesh.renderOrder = 1;
  return { object: mesh };
}
