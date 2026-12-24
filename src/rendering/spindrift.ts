import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, clamp, cos, cross, dot, float, Fn, instancedBufferAttribute, length, mod, normalize, positionWorld, smoothstep, texture, varyingProperty, vec2, vec3, vec4 } from 'three/tsl';
import { fireOn } from '../light/fires';
import { LIGHT } from '../light/surroundings';
import { AIR } from '../light/worldField';
import { rng } from '../world/noise';
import { overSolid } from './behind';
import { tornWater, vapour } from './froth';
import { phaseOf, SWELL, SWELLS, WIND } from './surge';

type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

const COUNT = 700, BOX = 300;

/** Foam that a storm tears off the crests and drives along just over the water. at: where the camera stands, level. */
export function makeSpindrift(at: THREE.UniformNode<'vec2', THREE.Vector2>): THREE.Mesh {
  const random = rng(113), quad = new THREE.InstancedBufferGeometry();
  quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  quad.instanceCount = COUNT;
  const seed = instancedBufferAttribute<'vec4'>(new THREE.InstancedBufferAttribute(Float32Array.from({ length: COUNT * 4 }, random), 4), 'vec4');
  const place = varyingProperty('vec4', 'driftPlace'), wind = vec3(Math.cos(WIND), 0, Math.sin(WIND));
  const material = overSolid(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  material.positionNode = Fn(() => {
    const corner = attribute<'vec3'>('position', 'vec3').xy;
    // The same shreds come round again in a box that goes with the camera
    const off = mod(seed.xy.mul(BOX).add(AIR.travel.mul(seed.z.mul(0.5).add(1.1))).sub(at), BOX).sub(BOX / 2).toVar(), p = off.add(at).toVar() as unknown as Vec2;
    const height = SWELLS.slice(0, 6).map((w) => cos(phaseOf(w, p)).mul(w.height)).reduce((a, b) => a.add(b) as never) as unknown as Float;
    const torn = smoothstep(0.05, 0.9, height).mul(AIR.gust(p).mul(0.8).add(0.3)).mul(smoothstep(1, 1.35, SWELL)).toVar();
    const centre = vec3(off.x, height.mul(SWELL).add(seed.w.mul(2)).add(0.8), off.y).toVar(), view = normalize(centre.add(vec3(at.x, 0, at.y)).sub(cameraPosition)).toVar();
    const up = normalize(cross(wind, view)).toVar(), lift = up.mul(dot(up, vec3(0, 1, 0)).lessThan(0).select(float(-1), float(1)));
    const from = length(vec2(off.x, off.y));
    place.assign(vec4(corner, seed.z.add(seed.w), torn.mul(smoothstep(BOX / 2, BOX * 0.3, from)).mul(smoothstep(4, 14, from))));
    const shown = torn.greaterThan(0.02).select(float(1), float(0));
    return centre.add(wind.mul(corner.x).mul(seed.w.mul(9).add(6)).add(lift.mul(corner.y).mul(seed.z.mul(0.8).add(0.5))).mul(shown));
  })();
  const seedling = place.z, strands = texture(tornWater(), vec2(place.y.mul(0.09).add(seedling.mul(3.1)), place.x.mul(0.3).add(seedling.mul(7.7)))), haze = texture(vapour(), vec2(place.x.mul(0.3).add(seedling.mul(5.3)), place.y.mul(0.1).add(seedling)));
  const body = smoothstep(1, 0.2, length(place.xy)).mul(clamp(strands.x.mul(0.8).add(haze.x.mul(0.7)).sub(0.2), 0, 1));
  const p = positionWorld as Vec3;
  material.colorNode = LIGHT.white(p, normalize(p.sub(cameraPosition)) as Vec3).mul(1.05).add(fireOn(p).mul(0.26));
  material.opacityNode = body.mul(place.w).mul(0.6);
  const mesh = new THREE.Mesh(quad, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  mesh.visible = false;
  return mesh;
}
