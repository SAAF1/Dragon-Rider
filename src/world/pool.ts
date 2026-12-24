import * as THREE from 'three/webgpu';
import { cameraPosition, clamp, dot, exp, float, length, max, mix, normalize, positionView, positionWorld, pow, reflect, screenUV, sin, smoothstep, texture, uniform, vec2, vec3 } from 'three/tsl';
import { LIGHT } from '../light/surroundings';
import { AIR } from '../light/worldField';
import { overSolid, solidAway, solidLight } from '../rendering/behind';
import { rippleTexture, SLOPE_RANGE } from '../rendering/ripples';
import { SUN } from '../rendering/sun';
import { GLADE_MATRIX, POOL } from './glade';
import type { WorldPart } from './index';

type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;

/** Still water that a small fall drops into: the bed shows through where it is shallow, the sky lies on it, and rings run out from the foot of the fall. */
export async function buildPool(): Promise<WorldPart> {
  const foot = uniform(new THREE.Vector2(POOL.foot.x, POOL.foot.z)), ripples = rippleTexture(256);
  const material = overSolid(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false }));
  const p = positionWorld, view = normalize(p.sub(cameraPosition)).toVar();
  const away = p.xz.sub(foot), from = length(away).toVar(), out = away.div(max(from, 0.05));

  // Rings from the foot of the fall, and small wind ripples
  const beat = from.mul(9).sub(AIR.time.mul(7.5));
  const ring = sin(beat).mul(0.6).add(sin(beat.mul(1.73).add(1)).mul(0.4)).mul(exp(from.mul(-0.55))).mul(0.24);
  const read = (metres: number, x: number, z: number) => texture(ripples, p.xz.div(metres).add(vec2(AIR.time.mul(x), AIR.time.mul(z)))).xy.sub(0.5).mul(SLOPE_RANGE * 2) as unknown as Vec2;
  const slope = read(2.3, 0.05, 0.02).add(read(0.83, -0.06, 0.05)).mul(0.13).add(read(0.6, 0.3, 0.34).mul(exp(from.mul(-1.1))).mul(0.9)).add(out.mul(ring));
  const n = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar() as unknown as Vec3;

  // What lies under the water, bent by its surface. Things that stand out of it are not under it
  const flat = positionView.z.negate();
  const bent = (screenUV as Vec2).add(slope.mul(0.05).mul(smoothstep(0, 0.5, solidAway().sub(flat)))) as Vec2;
  const where = solidAway(bent).greaterThan(flat).select(bent, screenUV) as unknown as Vec2;
  const deep = max(solidAway(where).sub(flat), 0).toVar();
  const lit = SUN.colour as unknown as Vec3, sun = lit.mul(LIGHT.sunShare(p)).toVar(), sky = LIGHT.fill(p, vec3(0, 1, 0) as unknown as Vec3).toVar();
  const clear = exp(vec3(1.5, 0.52, 0.6).mul(deep).negate()).toVar();
  const milky = exp(from.mul(-0.9));
  const body = mix(vec3(0.006, 0.04, 0.038), vec3(0.09, 0.2, 0.19), milky).mul(sun.mul(max(SUN.direction.y, 0.08)).add(sky)).mul(0.6);
  const under = solidLight(where).mul(clear).add(body.mul(vec3(1).sub(clear)));

  const facing = max(dot(n, view.negate()), 0.02);
  const fresnel = pow(float(1).sub(facing), 5).mul(0.98).add(0.02);
  const bounced = reflect(view, n);
  const mirror = LIGHT.mirror(p as unknown as Vec3, normalize(vec3(bounced.x, max(bounced.y, 0.02), bounced.z)) as unknown as Vec3, float(0.08));
  const glint = pow(max(dot(bounced, SUN.direction), 0), 420).mul(9).mul(sun);

  // Froth boils up where the water strikes, and threads of it drift out
  const net = texture(ripples, p.xz.div(1.1).sub(out.mul(AIR.time.mul(0.12)))).a, fine = texture(ripples, p.zx.div(0.47).add(AIR.time.mul(0.05))).a;
  const much = clamp(exp(from.mul(from).mul(-0.75)).mul(1.25).add(exp(from.mul(-0.8)).mul(0.36)).add(smoothstep(0.1, 0, deep).mul(0.12)), 0, 1.2);
  const foam = smoothstep(float(1).sub(much), float(1.5).sub(much), net.mul(0.62).add(fine.mul(0.5)));
  const white = vec3(0.8, 0.86, 0.85).mul(sun.mul(max(SUN.direction.y, 0.15)).add(sky)).mul(0.55);
  material.colorNode = mix(mix(under, mirror, fresnel).add(glint), white, foam);
  material.opacityNode = smoothstep(0, 0.025, deep);

  const mesh = new THREE.Mesh(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2), material);
  mesh.scale.set(POOL.rx * 1.35, 1, POOL.rz * 1.35);
  mesh.position.set(POOL.x, POOL.level, POOL.z).applyMatrix4(GLADE_MATRIX);
  mesh.rotation.setFromRotationMatrix(GLADE_MATRIX);
  mesh.renderOrder = 1;
  return { object: mesh };
}
